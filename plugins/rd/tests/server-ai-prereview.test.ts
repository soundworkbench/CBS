import { CANONICAL_STAGE_NODE_KEYS } from '../src/server/ai-prereview/audit-ipd-dimensions';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import { PMO_PREREVIEW_DELIVERABLES } from '../src/server/ipd/pmo-prereview-data';
import { DEFAULT_IPD_TEMPLATE_KEY } from '../src/server/ipd/pmo-prereview-seed';
import {
  AI_PREREVIEW_ACTION_NAMES,
  AI_PREREVIEW_COLLECTION_NAMES,
  AI_PREREVIEW_COLLECTIONS,
  AI_PREREVIEW_DDL_STATEMENTS,
  AI_PREREVIEW_INDEX_NAMES,
  AI_PREREVIEW_RESTRICTED_REST_COLLECTION_NAMES,
  CANONICAL_NINE_VETOS,
  LEGACY_FREETEXT_OMITTED_PLACEHOLDER,
  createAiPrereviewActions,
  ensureAiPrereviewTables,
  escapeMarkdownInline,
  extractMaterialCodes,
  parseSafeBigIntId,
  queryEcrsByLinkKeys,
  registerAiPrereviewCollections,
  sanitizeFormulaCell,
  sanitizeLegacyBriefMarkdown,
} from '../src/server/ai-prereview/index';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (Array.isArray(v)) {
      if (!v.map(String).includes(String(row[k]))) return false;
    } else if (String(row[k]) !== String(v)) {
      return false;
    }
  }
  return true;
}

function createMockDb(options: {
  dialect?: 'postgres' | 'sqlite';
  userRoles?: Array<{ userId: number | string; roleName: string }>;
  usersFallback?: Array<{ id: number | string; roles: Array<string | { name: string }> }>;
  omitRolesCollection?: boolean;
  seedTables?: Record<string, Array<Record<string, any>>>;
  uncreatedTables?: string[];
  missingPhysicalTables?: string[];
  errorTables?: string[];
  createDelayMs?: number;
} = {}) {
  const collections = new Map<string, any>();
  const tables = new Map<string, Array<Record<string, any>>>();
  const uncreated = new Set<string>(options.uncreatedTables ?? []);
  const missingPhysical = new Set<string>(options.missingPhysicalTables ?? []);
  const errorTables = new Set<string>(options.errorTables ?? []);
  const executedSql: string[] = [];
  const findAllCalls: Array<{ table: string; opts: Record<string, any> }> = [];
  let autoId = 1;

  if (options.userRoles) tables.set('rolesUsers', options.userRoles.map((r) => ({ ...r })));
  if (options.seedTables) {
    for (const [t, rows] of Object.entries(options.seedTables)) {
      tables.set(t, rows.map((r) => structuredClone(r)));
    }
  }

  function makeModel(name: string) {
    const getRows = () => {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    };
    const wrap = (row: Record<string, any>) => ({ ...row, toJSON: () => structuredClone(row) });
    const assertHealthy = () => {
      if (missingPhysical.has(name)) {
        const err: any = new Error(`relation "${name}" does not exist`);
        err.code = '42P01';
        throw err;
      }
      if (errorTables.has(name)) throw new Error(`simulated DB error on ${name}`);
    };

    return {
      async findAll(opts: Record<string, any> = {}) {
        assertHealthy();
        findAllCalls.push({ table: name, opts: structuredClone(opts) });
        let rows = getRows().filter((r) => matchesWhere(r, opts.where));
        if (Array.isArray(opts.order)) {
          rows = [...rows].sort((a, b) => {
            for (const [field, dir] of opts.order) {
              const av = a[field] instanceof Date ? a[field].getTime() : a[field];
              const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
              const m = String(dir).toUpperCase() === 'DESC' ? -1 : 1;
              if (av === bv) continue;
              if (av == null) return 1 * m;
              if (bv == null) return -1 * m;
              return (av > bv ? 1 : -1) * m;
            }
            return 0;
          });
        }
        const offset = typeof opts.offset === 'number' ? opts.offset : 0;
        const limit = typeof opts.limit === 'number' ? opts.limit : rows.length;
        return rows.slice(offset, offset + limit).map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        assertHealthy();
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async count(opts: Record<string, any> = {}) {
        assertHealthy();
        return getRows().filter((r) => matchesWhere(r, opts.where)).length;
      },
      async create(values: Record<string, any>) {
        assertHealthy();
        if (options.createDelayMs) await new Promise((r) => setTimeout(r, options.createDelayMs));
        const row = {
          id: autoId++,
          createdAt: new Date('2031-12-10T09:00:00.000Z'),
          ...structuredClone(values),
        };
        getRows().push(row);
        return wrap(row);
      },
    };
  }

  for (const name of new Set<string>([
    'rd_projects',
    'rd_workflow_nodes',
    'rd_node_deliverables',
    'rd_prereview_checklists',
    'rd_ipd_issues',
    'rd_plm_quality_issues',
    'rd_plm_ecrs',
    'rd_plm_substitute_audits',
    'rd_plm_compliance_certs',
    'rd_plm_hw_fw_compat',
    ...Object.keys(options.seedTables ?? {}),
  ])) {
    if (!uncreated.has(name)) collections.set(name, { name, model: makeModel(name) });
  }
  if (!options.omitRolesCollection) {
    collections.set('rolesUsers', { name: 'rolesUsers', model: makeModel('rolesUsers') });
  }

  const db: any = {
    collection(def: any) {
      if (!collections.has(def.name)) collections.set(def.name, { ...def, model: makeModel(def.name) });
      return collections.get(def.name);
    },
    getCollection: (name: string) => collections.get(name),
    getRepository(name: string) {
      if (name === 'users' && options.usersFallback) {
        return {
          async findOne(opts: { filterByTk: number | string }) {
            const found = options.usersFallback!.find((u) => String(u.id) === String(opts.filterByTk));
            return found ? { ...found, toJSON: () => structuredClone(found) } : null;
          },
        };
      }
      const col = collections.get(name);
      return col ? { find: (opts: any = {}) => col.model.findAll({ where: opts.filter }) } : undefined;
    },
    sequelize: {
      getDialect: () => options.dialect ?? 'postgres',
      async query(sql: string) {
        executedSql.push(sql);
        return [[], {}];
      },
    },
    _tables: tables,
    _executedSql: executedSql,
    _findAllCalls: findAllCalls,
  };
  registerAiPrereviewCollections(db);
  return db;
}

function makeCtx(options: {
  db: any;
  user?: Record<string, any> | null;
  headers?: Record<string, string>;
  body?: Record<string, any>;
  query?: Record<string, string>;
}): any {
  return {
    db: options.db,
    headers: options.headers ?? {},
    request: { method: 'POST', headers: options.headers ?? {}, body: options.body ?? {}, query: options.query ?? {} },
    action: { params: {} },
    state: { ...(options.user !== undefined ? { currentUser: options.user } : {}) },
    status: 200,
    body: undefined as any,
  };
}

function makeDvtRequiredDeliverables(projectCode: string) {
  return PMO_PREREVIEW_DELIVERABLES.filter((d) => d.stage === 'DVT' && d.isRequired).map((d, idx) => ({
    id: 500 + idx,
    project_work_item_id: projectCode,
    node_key: 'gate_tr5',
    deliverable_name: d.name,
    artifact_kind: d.suggestedArtifactKind,
    artifact_ref_id: `ART-${d.key}`,
    is_required: true,
    last_verified_status: 'pass',
    bound_by_role: '研发工程师',
  }));
}

function makeCanonicalVetoPassRows(projectCode: string, includeMp = false) {
  return CANONICAL_NINE_VETOS.filter((v) => includeMp || v.stage !== 'MP').map((v, idx) => ({
    id: 200 + idx,
    project_work_item_id: projectCode,
    node_key: CANONICAL_STAGE_NODE_KEYS[v.stage][0],
    item_key: v.itemKey,
    stage: v.stage,
    title: v.title,
    is_veto: true,
    verdict: 'pass',
    is_checked: true,
    checked_by_role: 'PMO评审员',
    evidence_note: '包含敏感自由文本 SyntheticNotePerson 不可泄露',
  }));
}

function makeReadySeedTables() {
  return {
    rd_projects: [
      {
        id: 101,
        work_item_id: 'PRJ-UNIT8637',
        name: 'UNIT8637 新一代防爆光学成像仪',
        source: 'native',
        stage: '验证',
        line_name: '工业光测仪',
        planning_product_code: '5011008500',
      },
    ],
    rd_workflow_nodes: [
      {
        id: 1,
        project_work_item_id: 'PRJ-UNIT8637',
        node_key: 'gate_tr5',
        stage_label: '验证',
        name: 'DVT 研发交付评审',
        status: 'done',
        owner_role: 'TR评审专家',
        delay_days: 5,
        is_tailored_out: false,
      },
    ],
    rd_node_deliverables: makeDvtRequiredDeliverables('PRJ-UNIT8637'),
    rd_prereview_checklists: [
      ...makeCanonicalVetoPassRows('PRJ-UNIT8637'),
      {
        id: 222,
        project_work_item_id: 'PRJ-UNIT8637',
        node_key: 'gate_tr5',
        item_key: 'crit_dvt_06',
        stage: 'DVT',
        title: 'BOM清单完善',
        is_veto: false,
        verdict: 'pass',
        is_checked: true,
        checked_by_role: '硬件工程师',
      },
    ],
    rd_ipd_issues: [
      {
        id: 31,
        issue_code: 'ISS-001',
        source_type: 'hardware_dvt',
        severity: 'S0',
        project_id: 'PRJ-UNIT8637',
        product_code: '5011008500',
        title: '电源纹波超标',
        status: 'closed',
        owner_name: '硬件工程师',
      },
    ],
    rd_plm_quality_issues: [
      {
        id: 41,
        issue_no: 'Q-DVT-001',
        project_work_item_id: 'PRJ-UNIT8637',
        material: '5011008500',
        stage: 'DVT',
        severity: 'S0致命',
        status: 'closed',
        owner_name: '测试负责人',
      },
    ],
    rd_plm_ecrs: [
      {
        id: 51,
        ecr_no: 'ECR-2026-001',
        reason_type: '工艺优化',
        affected_products_json: [{ material: '5011008500', name: 'UNIT8637' }],
        target_materials_json: ['5016001122'],
        safety_impact_flag: false,
        status: 'converted',
        evaluator: '结构工程师',
      },
    ],
    rd_plm_substitute_audits: [
      {
        id: 61,
        action: 'add_substitute',
        parent_sap_code: '5011008500',
        primary_sap_code: '30010011',
        result: 'allowed',
      },
    ],
    rd_plm_compliance_certs: [
      {
        id: 71,
        cert_no: 'EX-2026-8500',
        cert_type: '防爆Ex',
        material: '5011008500',
        expires_at: '2029-12-31T00:00:00.000Z',
        safety_critical: true,
        status: 'valid',
      },
    ],
    rd_plm_hw_fw_compat: [
      {
        id: 81,
        product_sap_code: '5011008500',
        hw_board_sap_code: '5016008501',
        hw_rev: 'RevC',
        firmware_release_id: 9,
        compat_status: 'default_ship',
      },
    ],
  };
}

describe('Schema, Line Budgets & 64-bit BIGINT Safety (P2-3)', () => {
  it('enforces <=60B indexes, <600L server files, rejects unsafe JS numbers & PG BIGINT overflow', async () => {
    expect(AI_PREREVIEW_COLLECTIONS).toHaveLength(1);
    expect(AI_PREREVIEW_COLLECTION_NAMES).toEqual(['rd_ai_prereview_runs']);
    expect(AI_PREREVIEW_RESTRICTED_REST_COLLECTION_NAMES).toEqual(['rd_ai_prereview_runs']);
    expect(AI_PREREVIEW_ACTION_NAMES).toEqual(['aiPrereviewRun', 'aiPrereviewHistoryList', 'aiPrereviewBriefGet']);
    for (const idx of AI_PREREVIEW_INDEX_NAMES) expect(Buffer.byteLength(idx, 'utf8')).toBeLessThanOrEqual(60);

    expect(parseSafeBigIntId('9007199254740993')).toBe('9007199254740993');
    expect(parseSafeBigIntId('9223372036854775808')).toBeNull(); // > PG BIGINT max

    const pgDb = createMockDb({ dialect: 'postgres' });
    expect((await ensureAiPrereviewTables(pgDb)).executed).toBe(AI_PREREVIEW_DDL_STATEMENTS.length);

    const dir = path.resolve(__dirname, '../src/server/ai-prereview');
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.ts'))) {
      const lines = fs.readFileSync(path.join(dir, file), 'utf8').split(/\r?\n/).length;
      expect(lines, `${file} exceeds 600L (${lines})`).toBeLessThan(600);
    }

    // Adjacent 64-bit BIGINT projects: unsafe JSON number rejected (400), exact string hits exact row
    const tables = makeReadySeedTables();
    tables.rd_projects = [
      { id: '9007199254740992', work_item_id: 'PRJ-A', name: '项目A', source: 'native', stage: '验证', line_name: '工业', planning_product_code: '9001A' },
      { id: '9007199254740993', work_item_id: 'PRJ-B', name: '项目B', source: 'native', stage: '验证', line_name: '工业', planning_product_code: '9001B' },
    ] as any;
    const db = createMockDb({ userRoles: [{ userId: 20, roleName: 'PMO' }], seedTables: tables });
    const actions = createAiPrereviewActions(db);

    const ctxUnsafeNum = makeCtx({
      db,
      user: { id: 20 },
      body: { project_id: 9007199254740992 + 1, stage_code: 'TR5' },
    });
    await actions.aiPrereviewRun(ctxUnsafeNum, async () => {});
    expect(ctxUnsafeNum.status).toBe(400);

    const ctxOverflowStr = makeCtx({
      db,
      user: { id: 20 },
      body: { project_id: '9223372036854775808', stage_code: 'TR5' },
    });
    await actions.aiPrereviewRun(ctxOverflowStr, async () => {});
    expect(ctxOverflowStr.status).toBe(400);

    const ctxExactStr = makeCtx({
      db,
      user: { id: 20 },
      body: { project_id: '9007199254740993', stage_code: 'TR5' },
    });
    await actions.aiPrereviewRun(ctxExactStr, async () => {});
    expect(ctxExactStr.status).toBe(201);
    expect(ctxExactStr.body.data.run.project_code).toBe('PRJ-B');
    expect(ctxExactStr.body.data.run.project_id).toBe('9007199254740993');
  });
});

describe('P0 Regressions — Stage/Node Veto Provenance & Per-Item Template Deliverables', () => {
  it('blocks TR5 when a Charter veto pass row is misplaced on MP/gate_tr6 (STAGE_MISMATCH)', async () => {
    const tables = makeReadySeedTables();
    const charterVeto = tables.rd_prereview_checklists.find((r) => r.item_key === 'crit_charter_03')!;
    charterVeto.stage = 'MP';
    charterVeto.node_key = 'gate_tr6';

    const db = createMockDb({ userRoles: [{ userId: 20, roleName: 'PMO' }], seedTables: tables });
    const ctx = makeCtx({ db, user: { id: 20 }, body: { project_code: 'PRJ-UNIT8637', stage_code: 'TR5' } });
    await createAiPrereviewActions(db).aiPrereviewRun(ctx, async () => {});

    expect(ctx.body.data.run.overall_verdict).toBe('veto_blocked');
    expect(ctx.body.data.run.veto_fail_count).toBe(1);
    const vItem = ctx.body.data.vetoItems.find((v: any) => v.itemKey === 'crit_charter_03');
    expect(vItem.diagnosticFlag).toBe('STAGE_MISMATCH');
    expect(vItem.passed).toBe(false);
    expect(vItem.sourceRecordId).toBeNull();
  });

  it('verifies each template deliverable spec & artifact_kind (11 versions of 1 spec still reports 10 missing) and blocks TR4A/TR6 aliasing', async () => {
    // 1. 11 revisions of only 1 DVT deliverable -> 10 missing!
    const tables = makeReadySeedTables();
    tables.rd_node_deliverables = Array.from({ length: 11 }, (_, i) => ({
      id: 600 + i,
      project_work_item_id: 'PRJ-UNIT8637',
      node_key: 'gate_tr5',
      deliverable_name: 'BOM清单',
      artifact_kind: 'ebom_baseline',
      artifact_ref_id: `EBOM-REV-${i + 1}`,
      is_required: true,
      last_verified_status: 'pass',
      bound_by_role: '硬件工程师',
    }));
    const db1 = createMockDb({ userRoles: [{ userId: 20, roleName: 'PMO' }], seedTables: tables });
    const ctx1 = makeCtx({ db: db1, user: { id: 20 }, body: { project_code: 'PRJ-UNIT8637', stage_code: 'TR5' } });
    await createAiPrereviewActions(db1).aiPrereviewRun(ctx1, async () => {});
    expect(ctx1.body.data.run.overall_verdict).toBe('conditional_pass');
    expect(ctx1.body.data.run.mandatory_missing_count).toBe(10);

    // 2. Wrong artifact_kind (document instead of ebom_baseline) -> KIND_MISMATCH
    const tablesKind = makeReadySeedTables();
    const bomDeliv = tablesKind.rd_node_deliverables.find((d) => d.deliverable_name === 'BOM清单')!;
    bomDeliv.artifact_kind = 'document';
    const db2 = createMockDb({ userRoles: [{ userId: 20, roleName: 'PMO' }], seedTables: tablesKind });
    const ctx2 = makeCtx({ db: db2, user: { id: 20 }, body: { project_code: 'PRJ-UNIT8637', stage_code: 'TR5' } });
    await createAiPrereviewActions(db2).aiPrereviewRun(ctx2, async () => {});
    expect(ctx2.body.data.run.mandatory_missing_count).toBe(1);
    const kindFinding = ctx2.body.data.run.findings_json.find((f: any) => f.diagnosticFlag === 'KIND_MISMATCH');
    expect(kindFinding).toBeTruthy();

    // 3. TR4A does NOT accept gate_tr5 deliverables
    const db3 = createMockDb({ userRoles: [{ userId: 20, roleName: 'PMO' }], seedTables: makeReadySeedTables() });
    const ctx3 = makeCtx({ db: db3, user: { id: 20 }, body: { project_code: 'PRJ-UNIT8637', stage_code: 'TR4A' } });
    await createAiPrereviewActions(db3).aiPrereviewRun(ctx3, async () => {});
    const delivDim = ctx3.body.data.dimensions.find((d: any) => d.dimension === 'deliverables');
    expect(delivDim.evidenceStatus).toBe('no_match');
  });
});

describe('P1 & P2 Regressions — Snapshot Name, Real PLM Linkages, Dual-ID Conflict, Zero PII & Legacy Brief Sanitization', () => {
  it('scopes history and briefs and rejects synchronized projects before replay or persistence', async () => {
    const tables = makeReadySeedTables();
    const projectCode = tables.rd_projects[0]!.work_item_id;
    tables.rd_projects.push({ ...tables.rd_projects[0]!, id: 102, work_item_id: 'P-2', source: 'meegle' });
    const db = createMockDb({ userRoles: [{ userId: 20, roleName: 'PMO' }], seedTables: tables });
    const actions = createAiPrereviewActions(db);
    const user = { id: 20 };
    const run = async (project_code: string) => {
      const ctx = makeCtx({ db, user, body: { project_code, stage_code: 'TR5', idempotency_key: 'scope-case' } });
      await actions.aiPrereviewRun(ctx, async () => {});
      return ctx;
    };
    const created = await run(projectCode);
    expect(created.status).toBe(201);
    const query = { project_code: 'P-2' };
    const history = makeCtx({ db, user, query });
    await actions.aiPrereviewHistoryList(history, async () => {});
    expect(history.body.data.rows).toHaveLength(0);
    expect(history.body.data.projects.map((p: any) => p.project_code)).toEqual(['P-2']);
    const brief = makeCtx({ db, user, query: { ...query, run_id: String(created.body.data.run.id) } });
    await actions.aiPrereviewBriefGet(brief, async () => {});
    expect(brief.status).toBe(404);
    expect((await run('P-2')).status).toBe(409);
    db._tables.get('rd_projects')![0]!.source = 'meegle';
    expect((await run(projectCode)).status).toBe(409);
    expect(db._tables.get('rd_ai_prereview_runs')).toHaveLength(1);
  });

  it('preserves historical snapshot project name after live rename, omits actor_user_id, blocks free-text PII, and sanitizes legacy brief HTML', async () => {
    const db = createMockDb({ userRoles: [{ userId: 20, roleName: 'PMO' }], seedTables: makeReadySeedTables() });
    const actions = createAiPrereviewActions(db);

    const ctxRun = makeCtx({ db, user: { id: 20, nickname: 'Synthetic Name' }, body: { project_id: 101, stage_code: 'TR5' } });
    await actions.aiPrereviewRun(ctxRun, async () => {});
    expect(ctxRun.status).toBe(201);
    expect(ctxRun.body.data.run.overall_verdict).toBe('ready');
    expect(ctxRun.body.data.run.readiness_score).toBe(100);
    // Zero PII: no evidence_note free text, no actor_user_id in executive brief response
    expect(JSON.stringify(ctxRun.body.data)).not.toContain('SyntheticNotePerson');
    expect(ctxRun.body.data.run.actor_user_id).toBeUndefined();

    // Rename live project -> historical run & history list MUST retain snapshot name
    db._tables.get('rd_projects')![0]!.name = '改名后的新项目名称';
    const ctxGet = makeCtx({ db, user: { id: 20 }, query: { run_id: String(ctxRun.body.data.run.id) } });
    await actions.aiPrereviewBriefGet(ctxGet, async () => {});
    expect(ctxGet.body.data.run.project_name).toBe('UNIT8637 新一代防爆光学成像仪');
    expect(ctxGet.body.data.run.actor_user_id).toBeUndefined();

    const ctxList = makeCtx({ db, user: { id: 20 }, query: { project_code: 'PRJ-UNIT8637' } });
    await actions.aiPrereviewHistoryList(ctxList, async () => {});
    expect(ctxList.body.data.rows[0].project_name).toBe('UNIT8637 新一代防爆光学成像仪');

    // Legacy row with raw HTML + javascript: link in brief_markdown MUST be sanitized
    db._tables.get('rd_ai_prereview_runs')!.push({
      id: 9999,
      project_id: 101,
      project_code: 'PRJ-UNIT8637',
      stage_code: 'TR5',
      run_mode: 'deterministic_audit',
      overall_verdict: 'ready',
      readiness_score: 100,
      veto_fail_count: 0,
      mandatory_missing_count: 0,
      findings_json: [],
      snapshot_json: null,
      brief_markdown: '# Legacy <script>alert(1)</script> [click](javascript:alert(1))',
      actor_user_id: 20,
      actor_name: 'PMO评审员',
      created_at: new Date('2026-12-01T00:00:00.000Z'),
    });
    const ctxLegacy = makeCtx({ db, user: { id: 20 }, query: { run_id: '9999' } });
    await actions.aiPrereviewBriefGet(ctxLegacy, async () => {});
    expect(ctxLegacy.body.data.snapshotStatus).toBe('not_retained');
    expect(ctxLegacy.body.data.briefMarkdown).not.toContain('<script>');
    expect(ctxLegacy.body.data.briefMarkdown).not.toContain('javascript:');
  });

  it('catches bound expired certs with different material, object-shaped ECR affected_products_json, product-only issues, dual-ID mismatch, and 42P01 missing physical tables', async () => {
    expect(extractMaterialCodes([{ material: '5011008500', sourceSap: '9006001' }])).toEqual([
      '5011008500',
      '9006001',
    ]);

    const tables = makeReadySeedTables();
    // 1. Bound compliance cert on gate_tr5 with a DIFFERENT material code
    tables.rd_node_deliverables.push({
      id: 901,
      project_work_item_id: 'PRJ-UNIT8637',
      node_key: 'gate_tr5',
      deliverable_name: '扩展防爆证书',
      artifact_kind: 'compliance_cert',
      artifact_ref_id: 'EX-ALT-999',
      is_required: false,
      last_verified_status: 'pass',
      bound_by_role: '合规认证工程师',
    });
    tables.rd_plm_compliance_certs.push({
      id: 72,
      cert_no: 'EX-ALT-999',
      cert_type: '防爆Ex',
      material: '9001OTHER',
      expires_at: '2024-01-01T00:00:00.000Z',
      safety_critical: true,
      status: 'expired',
    });
    // 2. Open safety-critical ECR linked via object `material` in affected_products_json
    tables.rd_plm_ecrs.push({
      id: 52,
      ecr_no: 'ECR-2026-099',
      reason_type: '品质整改',
      affected_products_json: [{ material: '5011008500', name: 'UNIT8637' }],
      target_materials_json: [],
      safety_impact_flag: true,
      status: 'evaluating',
      evaluator: '安规工程师',
    });
    // 3. Open S0 IPD issue linked ONLY via product_code (different project_id)
    tables.rd_ipd_issues.push({
      id: 32,
      issue_code: 'ISS-PROD-002',
      source_type: 'customer_complaint',
      severity: 'S0',
      project_id: 'PRJ-LEGACY-OTHER',
      product_code: '5011008500',
      title: '客诉致命问题',
      status: 'open',
      owner_name: '研发工程师',
    });

    const db = createMockDb({
      userRoles: [{ userId: 20, roleName: 'PMO' }],
      seedTables: tables,
      missingPhysicalTables: ['rd_plm_hw_fw_compat'],
    });
    const actions = createAiPrereviewActions(db);

    // Valid project_id + non-existent project_code MUST reject with 400 (NOT 201!)
    const ctxHalfMismatch = makeCtx({
      db,
      user: { id: 20 },
      body: { project_id: 101, project_code: 'PRJ-NONEXISTENT', stage_code: 'TR5' },
    });
    await actions.aiPrereviewRun(ctxHalfMismatch, async () => {});
    expect(ctxHalfMismatch.status).toBe(400);
    expect(db._tables.get('rd_ai_prereview_runs') ?? []).toHaveLength(0);

    // Run valid audit -> catches all 3 cross-key PLM/issue blockers + 42P01 TABLE_MISSING
    const ctx = makeCtx({ db, user: { id: 20 }, body: { project_id: 101, stage_code: 'TR5' } });
    await actions.aiPrereviewRun(ctx, async () => {});
    expect(ctx.status).toBe(201);

    const findings: any[] = ctx.body.data.run.findings_json;
    expect(findings.some((f) => f.sourceTable === 'rd_plm_compliance_certs' && f.sourceRecordId === 'EX-ALT-999')).toBe(true);
    expect(findings.some((f) => f.sourceTable === 'rd_plm_ecrs' && f.sourceRecordId === 'ECR-2026-099')).toBe(true);
    expect(findings.some((f) => f.sourceTable === 'rd_ipd_issues' && f.sourceRecordId === 'ISS-PROD-002')).toBe(true);

    const missingCompat = findings.find((f) => f.sourceTable === 'rd_plm_hw_fw_compat');
    expect(missingCompat.diagnosticFlag).toBe('TABLE_MISSING');
    expect(missingCompat.sourceRecordId).toBeNull();
    // Diagnostic provenance renders as `[诊断:TABLE_MISSING]`, NOT `#TABLE_MISSING`
    expect(ctx.body.data.briefCsv).toContain('rd_plm_hw_fw_compat [诊断:TABLE_MISSING]');
    expect(ctx.body.data.briefCsv).not.toContain('rd_plm_hw_fw_compat#TABLE_MISSING');
    expect(sanitizeFormulaCell('=1+1')).toBe("'=1+1");
    expect(escapeMarkdownInline('<b>hi</b>')).toBe('&lt;b&gt;hi&lt;/b&gt;');
  });

  it('enforces fail-closed 401/403 RBAC (ignoring X-Role), single-flight coalescing across id/code, and run_mode-aware idempotency', async () => {
    const db = createMockDb({
      omitRolesCollection: true,
      usersFallback: [
        { id: 10, roles: [{ name: 'viewer' }] },
        { id: 20, roles: [{ name: 'PMO' }] },
      ],
      seedTables: makeReadySeedTables(),
      createDelayMs: 20,
    });
    const actions = createAiPrereviewActions(db);

    const ctxAnon = makeCtx({ db, user: null, body: { project_id: 101, stage_code: 'TR5' } });
    await actions.aiPrereviewRun(ctxAnon, async () => {});
    expect(ctxAnon.status).toBe(401);

    const ctxViewer = makeCtx({
      db,
      user: { id: 10, nickname: 'Viewer' },
      headers: { 'X-Role': 'root' },
      body: { project_id: 101, stage_code: 'TR5' },
    });
    await actions.aiPrereviewRun(ctxViewer, async () => {});
    expect(ctxViewer.status).toBe(403);

    const ctxA = makeCtx({ db, user: { id: 20 }, body: { project_id: 101, stage_code: 'TR5', idempotency_key: 'k1' } });
    const ctxB = makeCtx({ db, user: { id: 20 }, body: { project_code: 'PRJ-UNIT8637', stage_code: 'TR5', idempotency_key: 'k1' } });
    await Promise.all([actions.aiPrereviewRun(ctxA, async () => {}), actions.aiPrereviewRun(ctxB, async () => {})]);
    expect(db._tables.get('rd_ai_prereview_runs')).toHaveLength(1);

    const ctxDiffMode = makeCtx({
      db,
      user: { id: 20 },
      body: { project_id: 101, stage_code: 'TR5', run_mode: 'ai_assisted', idempotency_key: 'k1' },
    });
    await actions.aiPrereviewRun(ctxDiffMode, async () => {});
    expect(ctxDiffMode.status).toBe(201);
    expect(db._tables.get('rd_ai_prereview_runs')).toHaveLength(2);
  });

  it('closes all round-3 edge cases: empty node_key veto block, missing template_key block, workflow/snapshot/history-list zero-PII, and filtered ECR queries', async () => {
    // 1. Empty node_key on canonical Charter veto -> STAGE_MISMATCH + veto_blocked
    const emptyNodeTables = makeReadySeedTables();
    emptyNodeTables.rd_prereview_checklists.find((r) => r.item_key === 'crit_charter_03')!.node_key = '';
    const db1 = createMockDb({ userRoles: [{ userId: 20, roleName: 'PMO' }], seedTables: emptyNodeTables });
    const ctx1 = makeCtx({ db: db1, user: { id: 20 }, body: { project_id: 101, stage_code: 'TR5' } });
    await createAiPrereviewActions(db1).aiPrereviewRun(ctx1, async () => {});
    expect(ctx1.body.data.run.overall_verdict).toBe('veto_blocked');
    expect(ctx1.body.data.vetoItems.find((v: any) => v.itemKey === 'crit_charter_03').diagnosticFlag).toBe('STAGE_MISMATCH');

    // 2. Explicit non-existent template_key -> TEMPLATE_UNAVAILABLE & NEVER returns ready
    const missingTplTables = makeReadySeedTables();
    (missingTplTables.rd_projects[0] as any).template_key = 'tpl_nonexistent_v9';
    const db2 = createMockDb({ userRoles: [{ userId: 20, roleName: 'PMO' }], seedTables: missingTplTables });
    const ctx2 = makeCtx({ db: db2, user: { id: 20 }, body: { project_id: 101, stage_code: 'TR5' } });
    await createAiPrereviewActions(db2).aiPrereviewRun(ctx2, async () => {});
    expect(ctx2.body.data.run.overall_verdict).not.toBe('ready');
    expect(ctx2.body.data.run.findings_json.some((f: any) => f.diagnosticFlag === 'TEMPLATE_UNAVAILABLE')).toBe(true);

    // 3. Workflow node free-text name + legacy snapshot veto evidence + history list brief_markdown sanitization
    const piiTables = makeReadySeedTables();
    piiTables.rd_workflow_nodes[0]!.status = 'doing';
    piiTables.rd_workflow_nodes[0]!.delay_days = 10;
    piiTables.rd_workflow_nodes[0]!.name = 'SyntheticNodePerson 评审节点';
    const db3 = createMockDb({ userRoles: [{ userId: 20, roleName: 'PMO' }], seedTables: piiTables });
    const actions3 = createAiPrereviewActions(db3);
    const ctx3 = makeCtx({ db: db3, user: { id: 20 }, body: { project_id: 101, stage_code: 'TR5' } });
    await actions3.aiPrereviewRun(ctx3, async () => {});
    expect(JSON.stringify(ctx3.body.data)).not.toContain('SyntheticNodePerson');

    // Verify ECR query on model adapter always pushes explicit where & limit (never unbounded scan)
    const ecrCalls = db3._findAllCalls.filter((c: any) => c.table === 'rd_plm_ecrs');
    expect(ecrCalls.length).toBeGreaterThan(0);
    for (const c of ecrCalls) {
      expect(c.opts.where && Object.keys(c.opts.where).length > 0).toBe(true);
      expect(typeof c.opts.limit).toBe('number');
    }

    // Legacy snapshot with synthetic name in vetoItems.evidenceSummary + raw HTML in history list brief_markdown
    db3._tables.get('rd_ai_prereview_runs')!.push({
      id: 8888,
      project_id: 101,
      project_code: 'PRJ-UNIT8637',
      stage_code: 'TR5',
      run_mode: 'deterministic_audit',
      overall_verdict: 'conditional_pass',
      readiness_score: 70,
      veto_fail_count: 0,
      mandatory_missing_count: 0,
      findings_json: [],
      snapshot_json: {
        schemaVersion: 1,
        projectName: 'UNIT8637',
        projectSource: 'native',
        dimensions: [{ dimension: 'deliverables', label: '阶段交付件齐套度', sourceTables: ['rd_node_deliverables'], evidenceStatus: 'verified', totalChecked: 1, passedCount: 1, failedCount: 0, warningCount: 0, summary: '包含 SyntheticDimPerson' }],
        vetoItems: [{ itemKey: 'crit_charter_03', stage: '立项', title: '3年目标市场空间之和大于3亿', verdict: 'pass', passed: true, applicableToStage: true, sourceTable: 'rd_prereview_checklists', sourceId: '200', sourceRecordId: '200', evidenceSummary: '由 SyntheticVetoPerson 审核确认', checkedByRole: 'SyntheticRolePerson' }],
        topRisks: [],
        recommendedActions: [],
      },
      brief_markdown: '# Raw',
      actor_user_id: 20,
      actor_name: 'PMO评审员',
      created_at: new Date('2026-12-01T00:00:00.000Z'),
    });
    db3._tables.get('rd_ai_prereview_runs')!.push({
      id: 8889,
      project_id: 101,
      project_code: 'PRJ-UNIT8637',
      stage_code: 'TR5',
      run_mode: 'deterministic_audit',
      overall_verdict: 'ready',
      readiness_score: 100,
      veto_fail_count: 0,
      mandatory_missing_count: 0,
      findings_json: [],
      snapshot_json: null,
      brief_markdown: '# Old <script>xss()</script>',
      actor_user_id: 20,
      actor_name: 'PMO评审员',
      created_at: new Date('2026-12-02T00:00:00.000Z'),
    });

    const ctxSnap = makeCtx({ db: db3, user: { id: 20 }, query: { run_id: '8888' } });
    await actions3.aiPrereviewBriefGet(ctxSnap, async () => {});
    expect(JSON.stringify(ctxSnap.body.data)).not.toContain('SyntheticVetoPerson');
    expect(JSON.stringify(ctxSnap.body.data)).not.toContain('SyntheticDimPerson');
    expect(JSON.stringify(ctxSnap.body.data)).not.toContain('SyntheticRolePerson');
    expect(ctxSnap.body.data.briefCsv).not.toContain('SyntheticVetoPerson');

    const ctxHist = makeCtx({ db: db3, user: { id: 20 }, query: { project_code: 'PRJ-UNIT8637' } });
    await actions3.aiPrereviewHistoryList(ctxHist, async () => {});
    const legacyRow = ctxHist.body.data.rows.find((r: any) => r.id === 8889);
    expect(legacyRow.brief_markdown).not.toContain('<script>');
  });
});

describe('Round-4 Codex Re-Review Regressions — TR4/TR4A Gate Isolation, LIMIT N+1 Truncation & Priority ECR, Strict Legacy Free-Text Removal', () => {
  it('P0: never lets gate_tr4 EVT deliverables satisfy TR4A when project explicitly binds the standard IPD template', async () => {
    const tables = makeReadySeedTables();
    // Bind explicit standard IPD template (where gate_tr4 has preReviewStage='EVT' and code='TR4')
    (tables.rd_projects[0] as any).template_key = DEFAULT_IPD_TEMPLATE_KEY;

    // Replace deliverables with ALL EVT required deliverables bound ONLY to gate_tr4 (none on gate_tr4a)
    const evtSpecs = PMO_PREREVIEW_DELIVERABLES.filter((d) => d.isRequired && d.stage === 'EVT');
    expect(evtSpecs.length).toBeGreaterThan(0);
    tables.rd_node_deliverables = evtSpecs.map((spec, idx) => ({
      id: 300 + idx,
      project_work_item_id: 'PRJ-UNIT8637',
      node_key: 'gate_tr4',
      deliverable_name: spec.name,
      artifact_kind: spec.suggestedArtifactKind,
      artifact_ref_id: `REF-EVT-${idx + 1}`,
      is_required: true,
      last_verified_status: 'pass',
      bound_by_role: '研发工程师',
    }));

    const db = createMockDb({ userRoles: [{ userId: 20, roleName: 'PMO' }], seedTables: tables });
    const actions = createAiPrereviewActions(db);

    // Sanity check: TR4 itself passes cleanly with gate_tr4 EVT deliverables
    const ctxTr4 = makeCtx({ db, user: { id: 20 }, body: { project_id: 101, stage_code: 'TR4' } });
    await actions.aiPrereviewRun(ctxTr4, async () => {});
    expect(ctxTr4.status).toBe(201);
    expect(ctxTr4.body.data.run.overall_verdict).toBe('ready');

    // P0 assertion: TR4A MUST NOT accept gate_tr4 deliverables and MUST NOT return ready!
    const ctxTr4a = makeCtx({ db, user: { id: 20 }, body: { project_id: 101, stage_code: 'TR4A' } });
    await actions.aiPrereviewRun(ctxTr4a, async () => {});
    expect(ctxTr4a.status).toBe(201);
    expect(ctxTr4a.body.data.run.overall_verdict).not.toBe('ready');
    expect(ctxTr4a.body.data.run.mandatory_missing_count).toBeGreaterThan(0);
    const delivDim = ctxTr4a.body.data.dimensions.find((d: any) => d.dimension === 'deliverables');
    expect(delivDim.evidenceStatus).toBe('no_match');
  });

  it('P1: 201 ECRs (1st evaluating + safety + issue-linked, next 200 converted) never misses the blocking ECR or returns ready (model & PG SQL paths + cert truncation)', async () => {
    const tables: Record<string, Record<string, any>[]> = makeReadySeedTables();
    // Issue directly linked to ECR #1
    tables.rd_ipd_issues = [
      {
        id: 31,
        issue_code: 'ISS-2026-001',
        source_type: 'dvt_bug',
        severity: 'P2',
        project_id: 'PRJ-UNIT8637',
        product_code: '5011008500',
        title: '关联 ECR 缺陷',
        status: 'closed',
        owner_name: '硬件工程师',
        linked_ecr_no: 'ECR-2026-0001',
      },
    ];
    // 201 ECRs for product 5011008500: ID=1 evaluating + safety_impact_flag=true; ID=2..201 converted
    const ecrs: Record<string, any>[] = [
      {
        id: 1,
        ecr_no: 'ECR-2026-0001',
        reason_type: '安规整改',
        affected_products_json: ['5011008500'],
        target_materials_json: [],
        safety_impact_flag: true,
        status: 'evaluating',
        evaluator: '安规工程师',
      },
    ];
    for (let i = 2; i <= 201; i += 1) {
      ecrs.push({
        id: i,
        ecr_no: `ECR-2026-${String(i).padStart(4, '0')}`,
        reason_type: '优化降本',
        affected_products_json: ['5011008500'],
        target_materials_json: [],
        safety_impact_flag: false,
        status: 'converted',
        evaluator: 'PLM管理员',
      });
    }
    tables.rd_plm_ecrs = ecrs;

    // (a) Model/adapter path: detects ECR-2026-0001 AND EVIDENCE_TRUNCATED, blocks ready
    const dbModel = createMockDb({ userRoles: [{ userId: 20, roleName: 'PMO' }], seedTables: tables });
    const ctxModel = makeCtx({ db: dbModel, user: { id: 20 }, body: { project_id: 101, stage_code: 'TR5' } });
    await createAiPrereviewActions(dbModel).aiPrereviewRun(ctxModel, async () => {});
    expect(ctxModel.status).toBe(201);
    expect(ctxModel.body.data.run.overall_verdict).not.toBe('ready');
    const modelFindings: any[] = ctxModel.body.data.run.findings_json;
    expect(modelFindings.some((f) => f.sourceTable === 'rd_plm_ecrs' && f.sourceRecordId === 'ECR-2026-0001')).toBe(true);
    expect(modelFindings.some((f) => f.sourceTable === 'rd_plm_ecrs' && f.diagnosticFlag === 'EVIDENCE_TRUNCATED')).toBe(true);

    // (b) PostgreSQL SQL path: verifies priority ORDER BY + LIMIT 201 truncation detection
    let capturedSql = '';
    let capturedBind: unknown[] = [];
    const pgDb: any = {
      sequelize: {
        getDialect: () => 'postgres',
        getQueryInterface: () => ({}),
        query: async (sql: string, opts?: { bind?: unknown[] }) => {
          capturedSql = sql;
          capturedBind = opts?.bind ?? [];
          const [linkedNos, prodCode, lim] = capturedBind as [string[] | null, string, number];
          const closedSet = new Set(['approved', 'converted', 'rejected', 'closed']);
          const filtered = ecrs.filter(
            (r) =>
              (Array.isArray(linkedNos) && linkedNos.includes(r.ecr_no)) ||
              (prodCode && r.affected_products_json.includes(prodCode)),
          );
          filtered.sort((a, b) => {
            const openDiff = (closedSet.has(a.status) ? 1 : 0) - (closedSet.has(b.status) ? 1 : 0);
            if (openDiff !== 0) return openDiff;
            const safetyDiff = (a.safety_impact_flag ? 0 : 1) - (b.safety_impact_flag ? 0 : 1);
            if (safetyDiff !== 0) return safetyDiff;
            const linkedDiff =
              (Array.isArray(linkedNos) && linkedNos.includes(a.ecr_no) ? 0 : 1) -
              (Array.isArray(linkedNos) && linkedNos.includes(b.ecr_no) ? 0 : 1);
            if (linkedDiff !== 0) return linkedDiff;
            return b.id - a.id;
          });
          return [filtered.slice(0, lim), {}];
        },
      },
      getCollection: (name: string) => (name === 'rd_plm_ecrs' ? { model: {} } : undefined),
    };
    const pgOutcome = await queryEcrsByLinkKeys(pgDb, {
      productCode: '5011008500',
      linkedEcrNos: ['ECR-2026-0001'],
      attributes: ['id', 'ecr_no', 'status', 'safety_impact_flag'],
      limit: 200,
    });
    expect(capturedSql).toContain('ORDER BY');
    expect(capturedSql).toContain('safety_impact_flag');
    expect(capturedSql).toContain('LIMIT $3');
    expect(capturedBind[2]).toBe(201);
    expect(pgOutcome.truncated).toBe(true);
    expect(pgOutcome.rows).toHaveLength(200);
    expect(pgOutcome.rows[0]?.ecr_no).toBe('ECR-2026-0001');

    // (c) Truncation on other bounded PLM table (201 valid certs) also emits EVIDENCE_TRUNCATED and blocks ready
    const certTables = makeReadySeedTables();
    certTables.rd_plm_compliance_certs = Array.from({ length: 201 }, (_, idx) => ({
      id: 700 + idx,
      cert_no: `CE-2026-${String(idx + 1).padStart(4, '0')}`,
      cert_type: 'CE',
      material: '5011008500',
      expires_at: '2029-12-31T00:00:00.000Z',
      safety_critical: false,
      status: 'valid',
    }));
    const dbCert = createMockDb({ userRoles: [{ userId: 20, roleName: 'PMO' }], seedTables: certTables });
    const ctxCert = makeCtx({ db: dbCert, user: { id: 20 }, body: { project_id: 101, stage_code: 'TR5' } });
    await createAiPrereviewActions(dbCert).aiPrereviewRun(ctxCert, async () => {});
    expect(ctxCert.body.data.run.overall_verdict).not.toBe('ready');
    expect(
      ctxCert.body.data.run.findings_json.some(
        (f: any) => f.sourceTable === 'rd_plm_compliance_certs' && f.diagnosticFlag === 'EVIDENCE_TRUNCATED',
      ),
    ).toBe(true);
  });

  it('P1: strictly omits legacy free-text names from history list, detail, snapshot, Markdown, and CSV (rebuilding from controlled fields only)', async () => {
    expect(sanitizeLegacyBriefMarkdown('旧简报含 SyntheticDirectPerson')).toBe(
      LEGACY_FREETEXT_OMITTED_PLACEHOLDER,
    );

    const db = createMockDb({
      userRoles: [{ userId: 20, roleName: 'PMO' }],
      seedTables: { ...makeReadySeedTables(), rd_ai_prereview_runs: [] },
    });
    const actions = createAiPrereviewActions(db);

    // 1. Legacy row WITHOUT snapshot_json containing synthetic names in brief_markdown & findings_json
    db._tables.get('rd_ai_prereview_runs')!.push({
      id: 9501,
      project_id: 101,
      project_code: 'PRJ-UNIT8637',
      stage_code: 'TR5',
      run_mode: 'deterministic_audit',
      overall_verdict: 'conditional_pass',
      readiness_score: 75,
      veto_fail_count: 0,
      mandatory_missing_count: 1,
      findings_json: [
        {
          findingId: 'deliv_missing_dvt_report',
          dimension: 'deliverables',
          title: '负责人 SyntheticLegacyTitleName 未提交 DVT 报告',
          severity: 'critical',
          status: 'missing',
          isVeto: false,
          evidenceStatus: 'partial',
          sourceTable: 'rd_node_deliverables',
          sourceId: 'MISSING_DELIVERABLE',
          sourceRecordId: null,
          diagnosticFlag: 'MISSING_DELIVERABLE',
          evidenceSummary: '历史自由文本：由 SyntheticLegacyEvidenceName 跟进确认',
          ownerRole: 'SyntheticLegacyOwnerName',
          recommendedAction: '联系 SyntheticLegacyActionName 补充归档',
          deductionPoints: 15,
        },
      ],
      snapshot_json: null,
      brief_markdown: '# 历史评审简报\n评审人：SyntheticLegacyBriefName 主持评审',
      actor_user_id: 20,
      actor_name: 'SyntheticLegacyActorName',
      created_at: new Date('2026-12-01T00:00:00.000Z'),
    });

    // 2. Historical row WITH snapshot_json containing synthetic names in topRisks, recommendedActions & dimension label
    db._tables.get('rd_ai_prereview_runs')!.push({
      id: 9502,
      project_id: 101,
      project_code: 'PRJ-UNIT8637',
      stage_code: 'TR5',
      run_mode: 'deterministic_audit',
      overall_verdict: 'conditional_pass',
      readiness_score: 80,
      veto_fail_count: 0,
      mandatory_missing_count: 0,
      findings_json: [
        {
          findingId: 'issue_open_10',
          dimension: 'issues_defects',
          title: '历史问题含 SyntheticSnapFindingTitle',
          severity: 'warning',
          status: 'warning',
          isVeto: false,
          evidenceStatus: 'verified',
          sourceTable: 'rd_ipd_issues',
          sourceId: '10',
          sourceRecordId: '10',
          diagnosticFlag: null,
          evidenceSummary: '包含 SyntheticSnapEvidenceName 的自由文本描述',
          ownerRole: '硬件工程师',
        },
      ],
      snapshot_json: {
        schemaVersion: 1,
        projectName: 'UNIT8637',
        projectSource: 'native',
        dimensions: [
          {
            dimension: 'issues_defects',
            label: 'SyntheticSnapDimLabel',
            sourceTables: ['rd_ipd_issues'],
            evidenceStatus: 'verified',
            totalChecked: 1,
            passedCount: 0,
            failedCount: 0,
            warningCount: 1,
            summary: 'SyntheticSnapDimSummary',
          },
        ],
        vetoItems: [],
        topRisks: [
          {
            findingId: 'issue_open_10',
            dimension: 'issues_defects',
            title: 'SyntheticSnapRiskTitle',
            severity: 'warning',
            status: 'warning',
            isVeto: false,
            evidenceStatus: 'verified',
            sourceTable: 'rd_ipd_issues',
            sourceId: '10',
            sourceRecordId: '10',
            diagnosticFlag: null,
            evidenceSummary: 'SyntheticSnapRiskName 跟进中',
            ownerRole: '硬件工程师',
          },
        ],
        recommendedActions: ['请 SyntheticSnapActionName 立即处理'],
      },
      brief_markdown: '# Raw SyntheticSnapRawBrief',
      actor_user_id: 20,
      actor_name: 'PMO评审员',
      created_at: new Date('2026-12-02T00:00:00.000Z'),
    });

    const forbiddenNames = [
      'SyntheticLegacyTitleName',
      'SyntheticLegacyEvidenceName',
      'SyntheticLegacyOwnerName',
      'SyntheticLegacyActionName',
      'SyntheticLegacyBriefName',
      'SyntheticLegacyActorName',
      'SyntheticSnapFindingTitle',
      'SyntheticSnapEvidenceName',
      'SyntheticSnapDimLabel',
      'SyntheticSnapDimSummary',
      'SyntheticSnapRiskTitle',
      'SyntheticSnapRiskName',
      'SyntheticSnapActionName',
      'SyntheticSnapRawBrief',
    ];

    // Check history list
    const ctxList = makeCtx({ db, user: { id: 20 }, query: { project_code: 'PRJ-UNIT8637' } });
    await actions.aiPrereviewHistoryList(ctxList, async () => {});
    expect(ctxList.status).toBe(200);
    const listSerialized = JSON.stringify(ctxList.body.data);
    for (const name of forbiddenNames) {
      expect(listSerialized).not.toContain(name);
    }
    const legacyListRow = ctxList.body.data.rows.find((r: any) => r.id === 9501);
    expect(legacyListRow.brief_markdown).toContain(LEGACY_FREETEXT_OMITTED_PLACEHOLDER);

    // Check legacy detail (no snapshot): JSON, briefMarkdown, briefSafeText, briefCsv
    const ctxLegacyDetail = makeCtx({ db, user: { id: 20 }, query: { run_id: '9501' } });
    await actions.aiPrereviewBriefGet(ctxLegacyDetail, async () => {});
    expect(ctxLegacyDetail.status).toBe(200);
    const legacyDetailSerialized = JSON.stringify(ctxLegacyDetail.body.data);
    for (const name of forbiddenNames) {
      expect(legacyDetailSerialized).not.toContain(name);
      expect(ctxLegacyDetail.body.data.briefMarkdown).not.toContain(name);
      expect(ctxLegacyDetail.body.data.briefSafeText).not.toContain(name);
      expect(ctxLegacyDetail.body.data.briefCsv).not.toContain(name);
    }
    expect(ctxLegacyDetail.body.data.briefMarkdown).toContain(LEGACY_FREETEXT_OMITTED_PLACEHOLDER);
    expect(ctxLegacyDetail.body.data.briefCsv).toContain(LEGACY_FREETEXT_OMITTED_PLACEHOLDER);

    // Check snapshot detail: JSON, snapshot_json, briefMarkdown, briefSafeText, briefCsv
    const ctxSnapDetail = makeCtx({ db, user: { id: 20 }, query: { run_id: '9502' } });
    await actions.aiPrereviewBriefGet(ctxSnapDetail, async () => {});
    expect(ctxSnapDetail.status).toBe(200);
    const snapDetailSerialized = JSON.stringify(ctxSnapDetail.body.data);
    for (const name of forbiddenNames) {
      expect(snapDetailSerialized).not.toContain(name);
      expect(JSON.stringify(ctxSnapDetail.body.data.run.snapshot_json)).not.toContain(name);
      expect(ctxSnapDetail.body.data.briefMarkdown).not.toContain(name);
      expect(ctxSnapDetail.body.data.briefSafeText).not.toContain(name);
      expect(ctxSnapDetail.body.data.briefCsv).not.toContain(name);
    }
  });
});
