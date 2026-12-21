import { describe, expect, it, vi } from 'vitest';
import { createMockDb, makeCtx, makeReadySeedTables } from './ai-prereview-fixtures';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import { PMO_PREREVIEW_DELIVERABLES } from '../src/server/ipd/pmo-prereview-data';
import { DEFAULT_IPD_TEMPLATE_KEY } from '../src/server/ipd/pmo-prereview-seed';
import {
  LEGACY_FREETEXT_OMITTED_PLACEHOLDER, createAiPrereviewActions,
  queryEcrsByLinkKeys, sanitizeLegacyBriefMarkdown,
} from '../src/server/ai-prereview/index';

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
