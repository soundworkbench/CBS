import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  buildInsightActionsDdlStatements,
  createInsightActionsActions,
  ensureInsightActionsTables,
  INSIGHT_ACTIONS_ACTION_NAMES,
  INSIGHT_ACTIONS_COLLECTION_NAMES,
  INSIGHT_ACTIONS_COLLECTIONS,
  INSIGHT_ACTIONS_CONSTRAINT_NAMES,
  INSIGHT_ACTIONS_INDEX_NAMES,
  INSIGHT_ACTIONS_RESTRICTED_REST_COLLECTION_NAMES,
  registerInsightActionsCollections,
  RESTRICTED_REST_COLLECTION_NAMES,
} from '../src/server/insight-actions/index';

import { callAction, createMockDb, mockDataApi } from './insight-actions-test-fixtures';

describe('Insight Actions Engine — Schema, Security, Rules & Conversion Closed Loop', () => {
  it('exports 2 native collections, restricted REST aliases, <=60B names, and idempotent DDL blocking people', async () => {
    expect(INSIGHT_ACTIONS_COLLECTIONS).toHaveLength(2);
    expect(INSIGHT_ACTIONS_COLLECTION_NAMES).toEqual([
      'rd_insight_sync_watermarks',
      'rd_insight_recommendations',
    ]);
    expect(INSIGHT_ACTIONS_RESTRICTED_REST_COLLECTION_NAMES).toEqual(
      RESTRICTED_REST_COLLECTION_NAMES,
    );
    expect(INSIGHT_ACTIONS_ACTION_NAMES).toHaveLength(8);

    for (const idx of INSIGHT_ACTIONS_INDEX_NAMES) {
      expect(Buffer.byteLength(idx, 'utf8')).toBeLessThanOrEqual(60);
    }
    for (const chk of INSIGHT_ACTIONS_CONSTRAINT_NAMES) {
      expect(Buffer.byteLength(chk, 'utf8')).toBeLessThanOrEqual(60);
    }

    const ddl = buildInsightActionsDdlStatements().join('\n');
    expect(ddl).toContain('"section" <> \'people\'');
    expect(ddl).toContain('chk_rd_ins_wm_section');
    expect(ddl).toContain('ADD COLUMN IF NOT EXISTS "pending_signals_json" JSONB');
    expect(ddl).toContain('ADD COLUMN IF NOT EXISTS "cursor_updated_since" TIMESTAMPTZ');

    const pgDb = createMockDb({ dialect: 'postgres' });
    const pgRes = await ensureInsightActionsTables(pgDb);
    expect(pgRes.executed).toBeGreaterThanOrEqual(10);

    const sqliteDb = createMockDb({ dialect: 'sqlite' });
    const sqRes = await ensureInsightActionsTables(sqliteDb);
    expect(sqRes.executed).toBe(0);
  });

  it('gracefully degrades to local_signals_only without token and generates recommendations from local tables', async () => {
    const db = createMockDb({
      userRoles: [{ userId: 21, roleName: 'rd_pmo' }],
      seedTables: {
        rd_intel_signals: [
          {
            signal_code: 'INT-101',
            source_url: 'https://example.org/market/INT-101',
            product_line: 'IM',
            category: 'competitor_move',
            title: '海洋风场叶片光谱在线监测系统',
            summary: '头部厂商密集发布试验风场专项光学监测整机',
            weighted_score: 88,
            status: 'shortlisted',
          },
          {
            signal_code: 'INT-102',
            source_url: 'https://example.org/news/INT-102',
            product_line: 'DA',
            category: 'tech_trend',
            title: '低功耗无线光学传感阵列',
            summary: '电池供电无线 LoRa 节点成为行业新趋势',
            weighted_score: 76,
            status: 'new',
          },
        ],
        rd_rma_feedbacks: [
          {
            rma_code: 'RMA-001',
            product_sap_code: '50100018',
            product_model: 'GRID12',
            failure_symptom: '低温 -20C 麦克风阵列灵敏度漂移',
            severity: 'major',
            status: 'open',
          },
          {
            rma_code: 'RMA-002',
            product_sap_code: '50100018',
            product_model: 'GRID12',
            failure_symptom: '连续运行 4 小时主板温升触发降频',
            severity: 'critical',
            status: 'analyzing',
          },
        ],
        rd_plm_compliance_certs: [
          {
            cert_no: 'CERT-EX-01',
            cert_type: 'Ex认证',
            material: '50100018',
            status: 'expiring_soon',
          },
        ],
        rd_tech_trl_assessments: [],
      },
    });
    const actions = createInsightActionsActions(db, { env: {} });

    const statusRes = await callAction(actions, 'insightSyncStatus', { user: { id: 21 } });
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.configured).toBe(false);
    expect(statusRes.body.mode).toBe('local_signals_only');

    const genRes = await callAction(actions, 'insightRecsGenerate', {
      user: { id: 21 },
      body: {},
    });
    expect(genRes.status).toBe(200);
    expect(genRes.body.configured).toBe(false);
    expect(genRes.body.mode).toBe('local_signals_only');
    expect(genRes.body.created).toBeGreaterThanOrEqual(3);

    const types = new Set(genRes.body.recommendations.map((r: any) => r.rec_type));
    expect(types.has('new_charter')).toBe(true);
    expect(types.has('product_upgrade')).toBe(true);
    expect(types.has('tech_preresearch')).toBe(true);
    for (const r of genRes.body.recommendations) {
      expect(r.evidence_json.length).toBeGreaterThanOrEqual(1);
    }
  });

  it('generates all 4 categories deterministically, preserves human decisions on re-scan, and executes 4 transactional conversions + 409/CAS guards', async () => {
    const db = createMockDb({
      userRoles: [{ userId: 30, roleName: 'admin' }],
      seedTables: {
        rd_projects: [
          { id: 501, work_item_id: 'PRJ-IM-2026', name: '新一代防护光学成像仪', stage: '开发', status: 'open' },
        ],
        rd_plm_parts: [],
        rd_plm_compliance_certs: [],
        rd_tech_trl_assessments: [
          { tech_code: 'TECH-001', tech_name: '边缘 AI 波形诊断算法', tech_domain: 'embedded_ai', current_trl: 2 },
        ],
      },
    });
    const upstreamPayload = {
      tenders: [
        {
          id: 'TND-1',
          title: '某石化集团模块储能热失控光学预警采购（要求 ATEX 防护）',
          application: '模块储能光学预警',
          productLine: 'IM' as const,
          budgetWan: 420,
          certRequirements: ['ATEX'],
          url: 'https://insights.example.com/tenders/TND-1',
          publishedAt: '2026-12-01T00:00:00Z',
        },
        {
          id: 'TND-2',
          title: '新能源储能电站光学早期泄漏监测招标',
          application: '模块储能光学预警',
          productLine: 'IM' as const,
          budgetWan: 260,
          url: 'https://insights.example.com/tenders/TND-2',
          publishedAt: '2026-12-05T00:00:00Z',
        },
      ],
      products: [
        {
          id: 'PRD-1',
          title: 'UltraCam Pro 256',
          vendor: 'RivalAcoustics',
          productLine: 'IM' as const,
          targetModelOrSap: 'GRID18',
          competitorHighlight: '256 通道 MEMS 阵列，动态范围 125 dB',
          gapMetrics: [
            { metric: '通道数', competitor: '256 路', reference: '128 路' },
            { metric: '防护等级', competitor: 'IP67', reference: 'IP54' },
          ],
          url: 'https://insights.example.com/products/models/PRD-1',
        },
      ],
      news: [
        {
          id: 'NEWS-1',
          techKeywords: ['edge_ai_measurement'],
          title: '工位巡检全面迈向边缘 AI 波形识别时代',
          summary: '低延迟边缘 AI 波形算法显著降低误报率',
          productLine: 'IM' as const,
          url: 'https://insights.example.com/news/NEWS-1',
        },
      ],
      exhibitions: [],
    };

    const actions = createInsightActionsActions(db, mockDataApi(upstreamPayload));
    const gen1 = await callAction(actions, 'insightRecsGenerate', {
      user: { id: 30 },
    });
    expect(gen1.status).toBe(200);
    const byType = new Map<string, any>();
    for (const r of gen1.body.recommendations) {
      expect(r.evidence_json.length).toBeGreaterThanOrEqual(1);
      byType.set(r.rec_type, r);
    }
    expect(byType.has('new_charter')).toBe(true);
    expect(byType.has('product_upgrade')).toBe(true);
    expect(byType.has('tech_preresearch')).toBe(true);
    expect(byType.has('tender_compliance')).toBe(true);

    // 1) new_charter -> rd_business_cases
    const charterRec = byType.get('new_charter');
    const conv1 = await callAction(actions, 'insightRecAdoptConvert', {
      user: { id: 30 },
      body: { id: charterRec.id, expected_lock_version: charterRec.lock_version },
    });
    expect(conv1.status).toBe(200);
    expect(conv1.body.target_type).toBe('business_case');
    expect(conv1.body.recommendation.status).toBe('adopted');
    expect(db._tables.get('rd_business_cases')).toHaveLength(1);
    expect(db._tables.get('rd_business_cases')[0].yearly_plan_json).toEqual([
      { year: 1, units: 0, asp: 0, unitCost: 0, opexK: 0 },
    ]);

    // Duplicate adopt -> 409
    const dupAdopt = await callAction(actions, 'insightRecAdoptConvert', {
      user: { id: 30 },
      body: { id: charterRec.id, expected_lock_version: conv1.body.recommendation.lock_version },
    });
    expect(dupAdopt.status).toBe(409);
    expect(db._tables.get('rd_business_cases')).toHaveLength(1);

    // 2) product_upgrade -> rd_plm_requirements (plus CAS conflict check first)
    const upgradeRec = byType.get('product_upgrade');
    const casErr = await callAction(actions, 'insightRecAdoptConvert', {
      user: { id: 30 },
      body: { id: upgradeRec.id, expected_lock_version: 999 },
    });
    expect(casErr.status).toBe(409);

    const conv2 = await callAction(actions, 'insightRecAdoptConvert', {
      user: { id: 30 },
      body: { id: upgradeRec.id, expected_lock_version: upgradeRec.lock_version },
    });
    expect(conv2.status).toBe(200);
    expect(conv2.body.target_type).toBe('requirement');
    expect(db._tables.get('rd_plm_requirements')).toHaveLength(1);

    // 3) tech_preresearch -> rd_tech_trl_assessments (TRL 1)
    const techRec = byType.get('tech_preresearch');
    const conv3 = await callAction(actions, 'insightRecAdoptConvert', {
      user: { id: 30 },
      body: { id: techRec.id, expected_lock_version: techRec.lock_version },
    });
    expect(conv3.status).toBe(200);
    expect(conv3.body.target_type).toBe('tech_trl');
    expect(conv3.body.target_record.current_trl).toBe(1);

    // 4) tender_compliance -> requires project_id (400 if missing, 404 if invalid, 200 with valid rd_projects)
    const compRec = byType.get('tender_compliance');
    const missingProj = await callAction(actions, 'insightRecAdoptConvert', {
      user: { id: 30 },
      body: { id: compRec.id, expected_lock_version: compRec.lock_version },
    });
    expect(missingProj.status).toBe(400);

    const badProj = await callAction(actions, 'insightRecAdoptConvert', {
      user: { id: 30 },
      body: { id: compRec.id, expected_lock_version: compRec.lock_version, project_id: 'NO-SUCH-PROJ' },
    });
    expect(badProj.status).toBe(404);

    const conv4 = await callAction(actions, 'insightRecAdoptConvert', {
      user: { id: 30 },
      body: { id: compRec.id, expected_lock_version: compRec.lock_version, project_id: 'PRJ-IM-2026' },
    });
    expect(conv4.status).toBe(200);
    expect(conv4.body.target_type).toBe('ipd_task');
    expect(db._tables.get('rd_ipd_tasks')).toHaveLength(1);

    // Re-running generation MUST NOT overwrite adopted recommendations or create duplicates
    const countBefore = db._tables.get('rd_insight_recommendations').length;
    const gen2 = await callAction(actions, 'insightRecsGenerate', {
      user: { id: 30 },
    });
    expect(gen2.status).toBe(200);
    expect(gen2.body.created).toBe(0);
    expect(gen2.body.skipped).toBeGreaterThanOrEqual(4);
    expect(db._tables.get('rd_insight_recommendations')).toHaveLength(countBefore);
  });

  it('supports snooze (30d), dismiss (requires reason), reopen, and expired-snooze auto reopen on rescan', async () => {
    const db = createMockDb({ userRoles: [{ userId: 40, roleName: 'plm_admin' }] });
    const upstream = {
      products: [
        {
          id: 'PRD-2',
          url: 'https://example.org/products/PRD-2',
          title: 'Rival Acoustic Pro',
          productLine: 'EL' as const,
          targetModelOrSap: 'KIT42',
          competitorHighlight: '本底噪声低 3dB',
        },
      ],
    };

    const actions = createInsightActionsActions(db, mockDataApi(upstream));
    const gen = await callAction(actions, 'insightRecsGenerate', {
      user: { id: 40 },
    });
    const rec = gen.body.recommendations[0];

    // Dismiss without reason -> 400
    const badDismiss = await callAction(actions, 'insightRecDismiss', {
      user: { id: 40 },
      body: { id: rec.id, expected_lock_version: rec.lock_version, decision_reason: ' ' },
    });
    expect(badDismiss.status).toBe(400);

    // Dismiss with reason -> 200
    const dismissed = await callAction(actions, 'insightRecDismiss', {
      user: { id: 40 },
      body: { id: rec.id, expected_lock_version: rec.lock_version, decision_reason: '本年度产线已排满' },
    });
    expect(dismissed.status).toBe(200);
    expect(dismissed.body.status).toBe('dismissed');
    expect(dismissed.body.decided_by_name).toBe('PLM管理员');

    const denied = await callAction(actions, 'insightRecSnooze', {
      user: { id: 40 },
      body: { id: rec.id, expected_lock_version: dismissed.body.lock_version },
    });
    expect(denied.status).toBe(409);
    expect(denied.body.code).toBe('INVALID_STATUS_TRANSITION');

    // Reopen -> 200
    const reopened = await callAction(actions, 'insightRecReopen', {
      user: { id: 40 },
      body: { id: rec.id, expected_lock_version: dismissed.body.lock_version },
    });
    expect(reopened.status).toBe(200);
    expect(reopened.body.status).toBe('open');

    // Snooze 30d -> 200, active snooze preserved on rescan
    const snoozed = await callAction(actions, 'insightRecSnooze', {
      user: { id: 40 },
      body: { id: rec.id, expected_lock_version: reopened.body.lock_version, days: 30 },
    });
    expect(snoozed.status).toBe(200);
    expect(snoozed.body.status).toBe('snoozed');

    const rescanWhileSnoozed = await callAction(actions, 'insightRecsGenerate', {
      user: { id: 40 },
    });
    expect(rescanWhileSnoozed.body.skipped).toBe(1);

    // Simulate expired snooze -> rescan reopens cleanly
    const stored = db._tables.get('rd_insight_recommendations')[0];
    stored.snooze_until = new Date('2020-01-01T00:00:00.000Z');
    const localActions = createInsightActionsActions(db, { env: {} });
    const open = await callAction(localActions, 'insightRecsList', { user: { id: 40 }, query: { status: 'open' } });
    expect(open.body.rows).toMatchObject([{ id: rec.id, status: 'open', snooze_until: null }]);
    const stats = await callAction(localActions, 'insightRecStats', { user: { id: 40 } });
    expect(stats.body).toMatchObject({ openCount: 1, snoozedCount: 0 });
    const rescanExpired = await callAction(actions, 'insightRecsGenerate', {
      user: { id: 40 },
    });
    expect(rescanExpired.body.reopened).toBe(1);
    expect(db._tables.get('rd_insight_recommendations')[0].status).toBe('open');
  });

  it('deduplicates sources and only treats an exact local product and certificate scope as matching', async () => {
    const tender = {
      source_id: 'TND-1', title: 'ATEX 认证成像仪招标', application: '示例区光学成像',
      cert_requirements: ['ATEX'],
      product_line: 'IM', product_model: 'MODEL-X1', url: 'https://example.org/tenders/TND-1',
    };
    const product = {
      source_id: 'PROD-1', title: '阵列光学相机',
      model: 'MODEL-X1',
      referenceBaseline: '未经核验的上游本地基线',
      specs: [{ key: 'array_size', value: 256, unit: '', reference: '伪造' }],
      officialUrl: 'https://example.org/products/PROD-1',
    };
    const db = createMockDb({
      userRoles: [{ userId: 20, roleName: 'rd_builder' }],
      seedTables: { rd_plm_compliance_certs: [
        { material: 'UNRELATED', cert_type: 'ATEX', status: 'valid' },
      ] },
    });
    const actions = createInsightActionsActions(db, mockDataApi({
      tenders: [tender, { ...tender, url: 'https://example.org/tenders/TND-2' }],
      products: [product, product],
    }));
    const scan = () => callAction(actions, 'insightRecsGenerate', { user: { id: 20 } });
    const first = await scan();
    const firstByType = new Map(first.body.recommendations.map((row: any) => [row.rec_type, row]));
    expect(firstByType.has('new_charter')).toBe(false);
    expect(firstByType.get('product_upgrade')).toMatchObject({
      target_model_or_sap: null, signal_count: 1, rationale: expect.stringContaining('待工程核验'),
    });
    expect(firstByType.get('tender_compliance')).toMatchObject({ signal_count: 1, priority: 'P0' });

    await db.getCollection('rd_plm_parts').model.create({ name: 'MODEL-X1', sap_code: '50100019' });
    await db.getCollection('rd_plm_part_params').model.create({
      sap_code: '50100019', param_key: 'array_size', raw_display_value: '128',
    });
    await db.getCollection('rd_plm_compliance_certs').model.create({
      material: '50100019', cert_type: 'ATEX', status: 'valid',
    });
    const matched = await scan();
    expect(matched.body.recommendations).toHaveLength(1);
    expect(matched.body.recommendations[0]).toMatchObject({
      rec_type: 'product_upgrade', target_model_or_sap: '50100019',
      comparison_json: { gapMetrics: [{ metric: 'array_size', competitor: '256', reference: '128' }] },
    });
  });

  it('uses only structured RMA fields and commits checkpoints only after the full scan is persisted', async () => {
    const db = createMockDb({
      userRoles: [{ userId: 20, roleName: 'rd_builder' }],
      seedTables: { rd_rma_feedbacks: [{
        id: 123, product_sap_code: '50100022', product_model: 'MODEL-X1',
        failure_symptom: 'PRIVATE_FIXTURE_TEXT name@example.com', root_cause_category: 'hardware',
        severity: 'critical', status: 'open',
      }] },
    });
    const deps = mockDataApi({});
    let productFails = true;
    let nextCursor: string | null = 'news-page-2';
    const cursors: Array<string | null> = [];
    deps.fetchImpl = async (url) => {
      const path = new URL(String(url));
      if (path.pathname.endsWith('/products')) return new Response(
        JSON.stringify({items: []}), { status: productFails ? 502 : 200 },
      );
      cursors.push(path.searchParams.get('cursor'));
      return Response.json({ items: [], nextCursor });
    };
    const actions = createInsightActionsActions(db, deps);
    const scan = () => callAction(actions, 'insightRecsGenerate', {
      user: { id: 20 }, body: { sections: ['news', 'products'] },
    });
    const table = (name: string) => db._tables.get(name) ?? [];
    const recTable = 'rd_insight_recommendations';
    const syncTable = 'rd_insight_sync_watermarks';

    expect((await scan()).status).toBe(502);
    expect(table(syncTable)).toEqual([]);
    expect(table(recTable)).toEqual([]);

    productFails = false;
    const create = vi.spyOn(db.getCollection(recTable).model, 'create');
    create.mockRejectedValueOnce(new Error('synthetic write failure'));
    expect((await scan()).status).toBe(500);
    expect(table(syncTable)).toEqual([]);
    expect(table(recTable)).toEqual([]);

    const upsert = vi.spyOn(db.getCollection(syncTable).model, 'upsert');
    upsert.mockRejectedValueOnce(new Error('synthetic checkpoint failure'));
    expect((await scan()).status).toBe(500);
    expect(table(syncTable)).toEqual([]);
    expect(table(recTable)).toEqual([]);

    const result = await scan();
    expect(result.body.recommendations).toMatchObject([{
      evidence_json: [{ section: 'internal_rma', entityId: '123', url: null }],
      rationale: expect.stringContaining('hardware 1 起'),
    }]);
    expect(JSON.stringify([table(recTable), result.body])).not.toContain('PRIVATE_FIXTURE_TEXT');
    expect(JSON.stringify([table(recTable), result.body])).not.toContain('name@example.com');
    expect(table(syncTable).find((row: any) => row.section === 'news').cursor_value).toBe('news-page-2');
    nextCursor = null;
    const terminal = await scan();
    expect(terminal.status).toBe(200);
    expect(cursors).toEqual([null, null, null, null, 'news-page-2']);
    expect(table(syncTable).find((row: any) => row.section === 'news')).toMatchObject({
      cursor_value: null, last_synced_at: expect.any(Date),
    });
  });

  it('serializes simultaneous scans, merges an unchanged replay and retries a unique insert conflict', async () => {
    for (const dialect of ['postgres', 'sqlite'] as const) {
      const db = createMockDb({ dialect, userRoles: [{ userId: 20, roleName: 'rd_builder' }] });
      const deps = mockDataApi({ products: [{
        id: 'PRD-009', product_line: 'IM', title: '光学相机规格', competitorHighlight: '阵列规格',
        url: 'https://example.org/products/PRD-009',
      }] });
      const actions = createInsightActionsActions(db, deps);
      const scan = () => callAction(actions, 'insightRecsGenerate', {
        user: { id: 20 }, body: { sections: ['products'] },
      });
      const model = db.getCollection('rd_insight_recommendations').model;
      vi.spyOn(model, 'create').mockRejectedValueOnce(Object.assign(new Error('unique conflict'), { code: '23505' }));
      const results = await Promise.all([scan(), scan()]);
      expect(results.map((result) => result.status)).toEqual([200, 200]);
      expect(results.map((result) => result.body.created)).toEqual([1, 0]);
      expect(results[1].body).toMatchObject({ updated: 0, skipped: 1 });
      expect(db._tables.get('rd_insight_recommendations')).toMatchObject([{ lock_version: 1 }]);
      expect(db._tables.get('rd_insight_sync_watermarks')).toHaveLength(1);
      expect(db._getTxCount()).toBe(3);
      expect(db._executedSql.filter((sql: string) => sql.includes('pg_advisory_xact_lock'))).toHaveLength(
        dialect === 'postgres' ? 3 : 0,
      );
    }
  });

  it('bounds business case codes and assigns separate target numbers to parallel conversions', async () => {
    const fullCode = 'D'.repeat(64);
    const seedRec = (id: number, rec_type: string) => ({
      id, rec_type, rec_code: `REC-${id}`, title: '对标改进', status: 'open', lock_version: 1,
      evidence_json: [{ section: 'products', entityId: `PRD-${id}`, title: '规格线索',
        url: `https://example.org/products/${id}` }],
    });
    const db = createMockDb({
      userRoles: [{ userId: 20, roleName: 'rd_builder' }],
      seedTables: {
        rd_insight_recommendations: [seedRec(11, 'new_charter'), seedRec(12, 'product_upgrade'), seedRec(13, 'product_upgrade')],
        rd_business_cases: [{ project_code: fullCode, scenario: 'base' }],
      },
    });
    const actions = createInsightActionsActions(db, { env: {} });
    const convert = (id: number, extras = {}) => callAction(actions, 'insightRecAdoptConvert', {
      user: { id: 20 }, body: { id, expected_lock_version: 1, ...extras },
    });
    expect((await convert(11, { project_code: fullCode + 'X' })).status).toBe(400);
    const business = await convert(11, { project_code: fullCode });
    expect(business.status).toBe(200);
    expect(business.body.target_code).toHaveLength(64);
    expect(business.body.target_code).not.toBe(fullCode);

    const conversions = await Promise.all([convert(12), convert(13)]);
    expect(conversions.map((result) => result.status)).toEqual([200, 200]);
    const codes = conversions.map((result) => result.body.target_code);
    expect(codes[0]).not.toBe(codes[1]);
    expect(db._tables.get('rd_plm_requirements')).toHaveLength(2);
    for (const converted of conversions) {
      expect(converted.body.target_record).not.toHaveProperty('created_by_user_id');
      expect(converted.body.target_record).not.toHaveProperty('owner_name');
    }
  });

  it('persists page-one structured evidence and matches a two-page scan across independent service instances', async () => {
    const pages = {
      first: { items: [{
        source_id: 'TND-101', title: '第一条招标原文', applications: ['energy_storage'],
        source_url: 'https://example.org/tenders/TND-101',
      }], next_cursor: 'page-2' },
      second: { items: [{
        source_id: 'TND-102', title: '第二条招标原文', application: '模块储能光学预警',
        source_url: 'https://example.org/tenders/TND-102',
      }, ...Array.from({ length: 199 }, (_, index) => ({
        source_id: `TND-${1000 + index}`, title: '无规则维度的填充项',
        source_url: `https://example.org/tenders/TND-${1000 + index}`,
      }))] },
    };
    const deps = mockDataApi({});
    const cursors: Array<string | null> = [];
    let failCheckpoint = false;
    deps.fetchImpl = async (request) => {
      const url = new URL(String(request));
      if (!url.pathname.endsWith('/tenders')) return Response.json({ items: [] });
      const cursor = url.searchParams.get('cursor');
      cursors.push(cursor);
      return Response.json(cursor ? pages.second : pages.first);
    };
    const opts = { userRoles: [{ userId: 20, roleName: 'rd_builder' }] };
    const db = createMockDb(opts);
    const firstService = createInsightActionsActions(db, deps);
    const secondService = createInsightActionsActions({ ...db }, { ...deps });
    const scan = (actions: ReturnType<typeof createInsightActionsActions>, body = {}) =>
      callAction(actions, 'insightRecsGenerate', { user: { id: 20 }, body });
    const charter = (result: Awaited<ReturnType<typeof scan>>) =>
      result.body.recommendations.filter((row: any) => row.rec_type === 'new_charter');
    const watermark = () => db._tables.get('rd_insight_sync_watermarks').find((row: any) => row.section === 'tenders');

    const first = await scan(firstService);
    expect(first.status).toBe(200);
    expect(charter(first)).toEqual([]);
    expect(watermark()).toMatchObject({
      cursor_value: 'page-2',
      pending_signals_json: [{ section: 'tenders', source_id: 'TND-101', scenario: 'energy_storage' }],
    });
    expect(watermark().pending_signals_json[0]).not.toHaveProperty('title');

    const wm = db.getCollection('rd_insight_sync_watermarks').model;
    const originalUpsert = wm.upsert.bind(wm);
    vi.spyOn(wm, 'upsert').mockImplementation(async (values: any) => {
      if (failCheckpoint && values.section === 'tenders') throw new Error('checkpoint write failed');
      return originalUpsert(values);
    });
    failCheckpoint = true;
    expect((await scan(secondService)).status).toBe(500);
    expect(watermark()).toMatchObject({
      cursor_value: 'page-2', pending_signals_json: [{ source_id: 'TND-101' }],
    });
    expect(db._tables.get('rd_insight_recommendations') ?? []).toEqual([]);

    failCheckpoint = false;
    const second = await scan(secondService);
    expect(second.status).toBe(200);
    expect(charter(second)).toMatchObject([{ signal_count: 2 }]);
    expect(db._tables.get('rd_insight_recommendations')).toHaveLength(1);
    expect(watermark().cursor_value).toBeNull();
    expect(watermark().pending_signals_json.map((row: any) => row.source_id)).toEqual(['TND-101', 'TND-102']);
    expect(watermark().fetched_count).toBe(200);
    expect(cursors).toEqual([null, 'page-2', 'page-2']);
    const status = await callAction(secondService, 'insightSyncStatus', { user: { id: 20 } });
    expect(JSON.stringify(status.body)).not.toMatch(/pending_signals_json|cursor_value|TND-101/);

    const combined = await scan(createInsightActionsActions(createMockDb(opts), deps), { maxPages: 2 });
    expect(combined.status).toBe(200);
    expect(charter(combined)).toEqual([
      expect.objectContaining({
        dedup_key: charter(second)[0].dedup_key,
        evidence_json: charter(second)[0].evidence_json,
        signal_count: 2,
      }),
    ]);
  });

  it('removes cached sources when the next page contains a deletion marker, including URL-less tombstones', async () => {
    for (const marker of [{ deleted: true }, { status: 'deleted' }]) {
      const db = createMockDb({ userRoles: [{ userId: 20, roleName: 'rd_builder' }] });
      const deps = mockDataApi({});
      const tender = (id: string) => ({
        source_id: id, application: 'energy_storage', source_url: `https://example.org/tenders/${id}`,
      });
      deps.fetchImpl = async (request) => {
        const url = new URL(String(request));
        if (!url.pathname.endsWith('/tenders')) return Response.json({ items: [] });
        return Response.json(url.searchParams.has('cursor')
          ? { items: [tender('TND-101'), { source_id: 'TND-101', ...marker }, tender('TND-102')] }
          : { items: [tender('TND-101')], nextCursor: 'page-2' });
      };
      const scan = (instance: typeof db) => callAction(
        createInsightActionsActions(instance, deps), 'insightRecsGenerate', { user: { id: 20 } },
      );
      const watermark = () => db._tables.get('rd_insight_sync_watermarks').find((row: any) => row.section === 'tenders');
      expect((await scan(db)).body.recommendations).toEqual([]);
      expect(watermark().pending_signals_json).toMatchObject([{ source_id: 'TND-101' }]);
      const second = await scan({ ...db });
      expect(second.status).toBe(200);
      expect(second.body.recommendations).toEqual([]);
      expect(watermark()).toMatchObject({
        cursor_value: null, pending_signals_json: [{ source_id: 'TND-102' }],
      });
      expect(db._tables.get('rd_insight_recommendations') ?? []).toEqual([]);
    }
  });

  it('evaluates above-capacity signals before retaining a balanced window of the most recent evidence', async () => {
    const db = createMockDb({ userRoles: [{ userId: 20, roleName: 'rd_builder' }] });
    const deps = mockDataApi({});
    const tender = (id: string, application: string) => ({
      id, application, url: `https://example.org/tenders/${id}`,
    });
    deps.fetchImpl = async (request) => {
      const url = new URL(String(request));
      return Response.json(url.searchParams.has('cursor') ? {
        items: Array.from({ length: 200 }, (_, index) => tender(`TND-${index + 500}`, 'industrial_monitoring')),
      } : {
        items: [tender('TND-101', 'energy_storage'), tender('TND-102', 'energy_storage'),
          tender('TND-103', 'area_imaging')],
        nextCursor: 'page-2',
      });
    };
    const generated = await callAction(createInsightActionsActions(db, deps), 'insightRecsGenerate', {
      user: { id: 20 }, body: { sections: ['tenders'], maxPages: 2 },
    });
    expect(generated.status).toBe(200);
    expect(generated.body.recommendations.map((row: any) => row.signal_count).sort((a: number, b: number) => a - b))
      .toEqual([2, 200]);
    const [watermark] = db._tables.get('rd_insight_sync_watermarks');
    const stored = watermark.pending_signals_json.map((row: any) => row.source_id);
    expect(stored).toHaveLength(200);
    expect(stored).toEqual(expect.arrayContaining(['TND-101', 'TND-102', 'TND-103', 'TND-699']));
    expect(stored).not.toContain('TND-500');
  });

  it('aggregates upstream compound IDs, exposes stable refs in list and RTM, and removes the same IDs in a delta', async () => {
    const db = createMockDb({
      userRoles: [{ userId: 20, roleName: 'rd_builder' }, { userId: 21, roleName: 'rd_viewer' }],
    });
    const overseas = 'overseas:usaspending:CONT_AWD_REVIEW-1';
    const catalog = 'catalog:SYNTH-1';
    const asOf = '2026-12-09T08:00:00.000Z';
    const browser = mockDataApi({
      tenders: [
        { id: '201', applications: ['energy_storage'], url: 'https://example.org/bids/201' },
        { id: overseas, applications: ['energy_storage'], region: 'overseas' },
      ],
      news: [
        { id: '31', category: 'sensor_array', url: 'https://example.org/articles/31' },
        { id: 'NEWS-32', category: 'sensor_array', url: 'https://example.org/articles/32' },
      ],
      products: [
        { id: catalog, model: 'SYNTH-1', product_line: 'L01' },
        { id: 'b17858fd-05ea-43ef-9f94-565f8d441310', product_line: 'IM', officialUrl: 'https://example.org/models/31' },
      ],
    });
    const browsing = createInsightActionsActions(db, {
      ...browser,
      fetchImpl: async (input, init) => {
        const payload = await (await browser.fetchImpl(input, init)).json();
        return Response.json({ ...payload, asOf });
      },
    });
    const user = { id: 20 };
    const result = await callAction(browsing, 'insightRecsGenerate', { user });
    expect(result.status).toBe(200);
    const recs = result.body.recommendations;
    const charter = recs.filter((row: any) => row.rec_type === 'new_charter');
    expect(charter).toMatchObject([{
      signal_count: 2,
      evidence_json: expect.arrayContaining([
        expect.objectContaining({ entityId: '201', url: 'https://insights.example.com/tenders/201' }),
        expect.objectContaining({ entityId: expect.stringMatching(/^ref:tenders-[a-f0-9]{10}$/), url: null, title: '内部摘要引用' }),
      ]),
    }]);
    const product = recs.find((row: any) =>
      row.rec_type === 'product_upgrade' && row.evidence_json[0].url === null);
    const productRef = product?.evidence_json[0].entityId;
    expect(productRef).toMatch(/^ref:products-[a-f0-9]{10}$/);
    const allEvidence = recs.flatMap((row: any) => row.evidence_json);
    expect(allEvidence).toEqual(expect.arrayContaining([
      expect.objectContaining({ url: 'https://insights.example.com/items/31' }),
      expect.objectContaining({ entityId: expect.stringMatching(/^ref:news-[a-f0-9]{10}$/), url: null }),
      expect.objectContaining({ url: 'https://insights.example.com/products/models/b17858fd-05ea-43ef-9f94-565f8d441310' }),
    ]));
    const buffer = (section: string) =>
      db._tables.get('rd_insight_sync_watermarks').find((row: any) => row.section === section).pending_signals_json;
    expect(buffer('tenders')).toMatchObject([{ source_id: '201' }, { source_id: overseas, source_url: null }]);
    expect(buffer('products')[0]).toMatchObject({ source_id: catalog, source_url: null });

    const list = await callAction(browsing, 'insightRecsList', { user: { id: 21 } });
    expect(list.status).toBe(200);
    expect(list.body.rows.find((row: any) => row.id === product.id).evidence_json[0].entityId).toBe(productRef);
    const converted = await callAction(browsing, 'insightRecAdoptConvert', {
      user, body: { id: product.id, expected_lock_version: product.lock_version },
    });
    expect(converted.status).toBe(200);
    const spec = db._tables.get('rd_plm_requirements')[0].spec_target;
    expect(spec).toContain(productRef);
    expect(spec).not.toContain('/products/models/');
    const visible = JSON.stringify([result.body, list.body, converted.body, spec, db._tables.get('rd_insight_recommendations')]);
    expect(visible).not.toContain(overseas);
    expect(visible).not.toContain(catalog);

    const requestedSections: string[] = [];
    const deltas = createInsightActionsActions({ ...db }, {
      ...mockDataApi({}),
      fetchImpl: async (input) => {
        const url = new URL(String(input));
        expect(url.searchParams.get('updated_since')).toBe(asOf);
        const section = url.pathname.endsWith('/tenders') ? 'tenders' : 'products';
        requestedSections.push(section);
        return Response.json({ items: [{ id: section === 'tenders' ? overseas : catalog, deleted: true, section }] });
      },
    });
    const delta = await callAction(deltas, 'insightRecsGenerate', {
      user, body: { sections: ['tenders', 'products'] },
    });
    expect(delta.status).toBe(200);
    expect(requestedSections).toEqual(['tenders', 'products']);
    expect(delta.body.recommendations.map((row: any) => row.rec_type)).toEqual(['product_upgrade']);
    expect(buffer('tenders').map((row: any) => row.source_id)).toEqual(['201']);
    expect(buffer('products').map((row: any) => row.source_id)).toEqual(['b17858fd-05ea-43ef-9f94-565f8d441310']);
  });

  it('requests incremental tombstones after browse and keeps the same since filter across incremental pages', async () => {
    const db = createMockDb({ userRoles: [{ userId: 20, roleName: 'rd_builder' }] });
    const firstAsOf = '2026-12-09T08:00:00.000Z';
    const deltaAsOf = '2026-12-09T08:10:00.000Z';
    const pageAsOf = '2026-12-09T08:20:00.000Z';
    const laterAsOf = '2026-12-09T08:30:00.000Z';
    const tender = (id: string) => ({
      id, application: 'energy_storage', url: `https://example.org/tenders/${id}`,
    });
    const calls: Array<[string | null, string | null]> = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const since = url.searchParams.get('updated_since');
      const cursor = url.searchParams.get('cursor');
      calls.push([since, cursor]);
      if (!since) {
        return Response.json({ items: [calls.length === 1 ? tender('TND-1') : tender('TND-2')], asOf: firstAsOf });
      }
      if (since === firstAsOf) {
        return Response.json({
          items: [{ id: 'TND-1', section: 'tenders', deleted: true }, tender('TND-2')],
          syncedAt: deltaAsOf,
        });
      }
      if (since === deltaAsOf && !cursor) {
        return Response.json({ items: [], nextCursor: 'delta-page-2', asOf: pageAsOf });
      }
      if (since === deltaAsOf && cursor === 'delta-page-2') {
        return Response.json({ items: [], asOf: laterAsOf });
      }
      return Response.json({ code: 'invalid_cursor' }, { status: 400 });
    };
    const scan = () => callAction(createInsightActionsActions({ ...db }, { ...mockDataApi({}), fetchImpl }),
      'insightRecsGenerate', { user: { id: 20 }, body: { sections: ['tenders'] } });
    const watermark = () => db._tables.get('rd_insight_sync_watermarks')[0];
    expect((await scan()).status).toBe(200);
    expect(watermark()).toMatchObject({
      last_synced_at: new Date(firstAsOf), pending_signals_json: [{ source_id: 'TND-1' }],
    });
    const delta = await scan();
    expect(delta.status).toBe(200);
    expect(delta.body.recommendations).toEqual([]);
    expect(watermark()).toMatchObject({
      cursor_value: null, last_synced_at: new Date(deltaAsOf), pending_signals_json: [{ source_id: 'TND-2' }],
    });
    expect(db._tables.get('rd_insight_recommendations') ?? []).toEqual([]);

    expect((await scan()).status).toBe(200);
    expect(watermark()).toMatchObject({
      cursor_value: 'delta-page-2', cursor_updated_since: new Date(deltaAsOf), last_synced_at: new Date(deltaAsOf),
    });
    expect((await scan()).status).toBe(200);
    expect(watermark()).toMatchObject({
      cursor_value: null, cursor_updated_since: null, last_synced_at: new Date(pageAsOf),
    });
    expect(calls).toEqual([[null, null], [firstAsOf, null], [deltaAsOf, null], [deltaAsOf, 'delta-page-2']]);
  });
});
