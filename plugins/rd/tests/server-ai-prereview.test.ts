import { describe, expect, it, vi } from 'vitest';
import { createMockDb, makeCtx, makeReadySeedTables } from './ai-prereview-fixtures';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import fs from 'node:fs';
import path from 'node:path';
import {
  AI_PREREVIEW_ACTION_NAMES,
  AI_PREREVIEW_COLLECTION_NAMES,
  AI_PREREVIEW_COLLECTIONS,
  AI_PREREVIEW_DDL_STATEMENTS,
  AI_PREREVIEW_INDEX_NAMES,
  AI_PREREVIEW_RESTRICTED_REST_COLLECTION_NAMES,
  createAiPrereviewActions,
  ensureAiPrereviewTables,
  escapeMarkdownInline,
  extractMaterialCodes,
  parseSafeBigIntId,
  sanitizeFormulaCell,
} from '../src/server/ai-prereview/index';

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
      artifact_kind: 'document',
      artifact_ref_id: `BOM-REV-${i + 1}`,
      is_required: true,
      last_verified_status: 'pass',
      bound_by_role: '硬件工程师',
    }));
    const db1 = createMockDb({ userRoles: [{ userId: 20, roleName: 'PMO' }], seedTables: tables });
    const ctx1 = makeCtx({ db: db1, user: { id: 20 }, body: { project_code: 'PRJ-UNIT8637', stage_code: 'TR5' } });
    await createAiPrereviewActions(db1).aiPrereviewRun(ctx1, async () => {});
    expect(ctx1.body.data.run.overall_verdict).toBe('conditional_pass');
    expect(ctx1.body.data.run.mandatory_missing_count).toBe(10);

    // 2. DVT accepts a BOM document, but the test report still requires a controlled artifact.
    const tablesKind = makeReadySeedTables();
    const bomDeliv = tablesKind.rd_node_deliverables.find((d) => d.deliverable_name === 'BOM清单')!;
    expect(bomDeliv.artifact_kind).toBe('document');
    const report = tablesKind.rd_node_deliverables.find((d) => d.deliverable_name === '软件功能测试报告')!;
    expect(report.artifact_kind).toBe('dvt_report');
    report.artifact_kind = 'document';
    const db2 = createMockDb({ userRoles: [{ userId: 20, roleName: 'PMO' }], seedTables: tablesKind });
    const ctx2 = makeCtx({ db: db2, user: { id: 20 }, body: { project_code: 'PRJ-UNIT8637', stage_code: 'TR5' } });
    await createAiPrereviewActions(db2).aiPrereviewRun(ctx2, async () => {});
    expect(ctx2.body.data.run.mandatory_missing_count).toBe(1);
    const kindFinding = ctx2.body.data.run.findings_json.find((f: any) => f.diagnosticFlag === 'KIND_MISMATCH');
    expect(kindFinding).toBeTruthy();
    expect(kindFinding.sourceRecordId).toBe(String(report.id));

    // 3. TR4A does NOT accept gate_tr5 deliverables
    const db3 = createMockDb({ userRoles: [{ userId: 20, roleName: 'PMO' }], seedTables: makeReadySeedTables() });
    const ctx3 = makeCtx({ db: db3, user: { id: 20 }, body: { project_code: 'PRJ-UNIT8637', stage_code: 'TR4A' } });
    await createAiPrereviewActions(db3).aiPrereviewRun(ctx3, async () => {});
    const delivDim = ctx3.body.data.dimensions.find((d: any) => d.dimension === 'deliverables');
    expect(delivDim.evidenceStatus).toBe('no_match');
  });
});

describe('P1 & P2 Regressions — Snapshot Name, Real PLM Linkages, Dual-ID Conflict, Zero PII & Legacy Brief Sanitization', () => {
  it('scopes history and briefs and allows local synchronized project audits with project-specific replay', async () => {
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
    const synced = await run('P-2');
    expect(synced.status).toBe(201);
    expect(synced.body.data.run.project_code).toBe('P-2');
    expect(synced.body.data.run.overall_verdict).toBe('pending');
    db._tables.get('rd_projects')![0]!.source = 'meegle';
    const replay = await run(projectCode);
    expect(replay.status).toBe(200);
    expect(replay.body.data.run.id).toBe(created.body.data.run.id);
    expect(db._tables.get('rd_ai_prereview_runs')).toHaveLength(2);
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
