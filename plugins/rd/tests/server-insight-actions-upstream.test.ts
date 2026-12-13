import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({ defineCollection: (collection: unknown) => collection }));

import { createInsightActionsActions } from '../src/server/insight-actions/index';
import { fetchInsightDataSection } from '../src/server/insight-actions/data-api-client';
import { canonicalEvidenceUrl, projectEvidenceLocator, readSourceId } from '../src/server/insight-actions/evidence-locators';
import { normalizeStructuredSignal } from '../src/server/insight-actions/structured-signals';
import { INSIGHT_ALLOWED_SECTIONS } from '../src/shared/insight-actions/index';
import { callAction, createMockDb, mockDataApi } from './insight-actions-test-fixtures';

// Synthetic examples of the 25-character output from upstream newArticleId().
const ARTICLE_ID = 'sample1aaaaaaaaaaaaaaaaaa';
const OTHER_ARTICLE_ID = 'sample2bbbbbbbbbbbbbbbbbb';
const ARTICLE_ID_24 = ARTICLE_ID.slice(0, 24);
const AS_OF = '2026-12-09T08:00:00.000Z';

describe('Insight Actions upstream identities', () => {
  it('accepts producer identities from all eight allowed sections and scopes their locators', () => {
    const ids = {
      news: [ARTICLE_ID, ARTICLE_ID_24],
      tenders: [ARTICLE_ID, 'overseas:usaspending:CONT_AWD_REVIEW-1'],
      companies: ['C-SAMPLE'],
      products: ['catalog:SYNTH-1', 'catalog:cn:263468', 'catalog:jbrain:PRD-01-004'],
      industries: ['I10.1', 'CI-consumer-phone'],
      applications: ['A7.5', 'CA-structure-durability'],
      exhibitions: ['preventica-lyon-2026', 'hannover-messe-2027'],
      taxonomy: ['L1', 'DA.02', 'SM-A1_1-I10_1', 'I10.1', 'A7.5'],
    };
    expect(Object.keys(ids).sort()).toEqual([...INSIGHT_ALLOWED_SECTIONS].sort());
    for (const section of INSIGHT_ALLOWED_SECTIONS) {
      for (const id of ids[section]) expect(readSourceId(id, section)).toBe(id);
      for (const slug of ['AVERY-125', 'john-doe-2026']) expect(readSourceId(slug, section)).toBeNull();
    }
    for (const invalid of [ARTICLE_ID.slice(0, 23), `${ARTICLE_ID}0`, ARTICLE_ID.toUpperCase(),
      `1${ARTICLE_ID.slice(1)}`, `${ARTICLE_ID.slice(0, 12)}-${ARTICLE_ID.slice(13)}`, 'z'.repeat(25), `${ARTICLE_ID}\n`]) {
      expect(readSourceId(invalid, 'news')).toBeNull();
    }
    expect(readSourceId(ARTICLE_ID, 'products')).toBeNull();
    expect(readSourceId('I10.1', 'applications')).toBeNull();
    expect(readSourceId('E-123', 'news')).toBeNull();
    expect(canonicalEvidenceUrl('tenders', ARTICLE_ID)).toBe(`https://insights.example.com/tenders/${ARTICLE_ID}`);
    const exhibition = 'preventica-lyon-2026';
    expect(projectEvidenceLocator('exhibitions', exhibition, null)).toEqual({
      entityId: expect.stringMatching(/^ref:exhibitions-[a-f0-9]{10}$/), url: null,
    });
  });

  it('derives a technology signal from upstream CUID news without storing prose and removes it in a delta', async () => {
    const db = createMockDb({ userRoles: [{ userId: 20, roleName: 'rd_builder' }, { userId: 21, roleName: 'rd_viewer' }] });
    const person = '虚构角色林莓弦';
    const title = `${person} 发布 MEMS 光学阵列研究简报`;
    const summary = `MEMS 光学阵列原理样机，由 ${person} 完成演示。`;
    const makeActions = (incremental: boolean) => createInsightActionsActions({ ...db }, {
      ...mockDataApi({}),
      fetchImpl: async (input) => {
        const url = new URL(String(input));
        expect(url.pathname).toBe('/api/data/v1/news');
        expect(url.searchParams.get('updated_since')).toBe(incremental ? AS_OF : null);
        const items = incremental ? [{ id: ARTICLE_ID, section: 'news', deleted: true, changedAt: AS_OF }] : [
          { id: ARTICLE_ID, siteUrl: `/items/${ARTICLE_ID}`, category: 'tech', url: null, title, summary },
          { id: OTHER_ARTICLE_ID, siteUrl: `/items/${OTHER_ARTICLE_ID}`, category: 'tech', title: '微机电传感架构', url: null },
          { id: ARTICLE_ID_24, siteUrl: `/people/${ARTICLE_ID_24}`, category: 'tech', url: null, title },
        ];
        return Response.json({ items, asOf: AS_OF });
      },
    });
    const req = { user: { id: 20 }, body: { sections: ['news'] } };
    const actions = makeActions(false);
    const first = await callAction(actions, 'insightRecsGenerate', req);
    const link = `https://insights.example.com/items/${ARTICLE_ID}`;
    expect(first.status).toBe(200);
    expect(first.body.recommendations).toMatchObject([{
      rec_type: 'tech_preresearch', signal_count: 2, title: '核心技术预研：高密度 MEMS 光学阵列',
      evidence_json: expect.arrayContaining([expect.objectContaining({ entityId: ARTICLE_ID, url: link })]),
    }]);
    const signals = () => db._tables.get('rd_insight_sync_watermarks')[0].pending_signals_json;
    expect(signals()).toMatchObject([
      { source_id: ARTICLE_ID, source_url: link, tech_codes: ['sensor_array'] }, { source_id: OTHER_ARTICLE_ID, tech_codes: ['sensor_array'] },
    ]);
    const firstStored = JSON.stringify([...db._tables.values()]);
    const list = await callAction(actions, 'insightRecsList', { user: { id: 21 } });
    expect(list.status).toBe(200);
    expect(list.body.rows[0].evidence_json).toEqual(first.body.recommendations[0].evidence_json);
    const stats = await callAction(actions, 'insightRecStats', { user: { id: 21 } });
    const sync = await callAction(actions, 'insightSyncStatus', { user: { id: 21 } });
    expect(stats.status).toBe(200);
    expect(sync.status).toBe(200);

    const next = await callAction(makeActions(true), 'insightRecsGenerate', req);
    expect(next.status).toBe(200);
    expect(next.body.recommendations).toMatchObject([{ rec_type: 'tech_preresearch', signal_count: 1,
      evidence_json: [{ entityId: OTHER_ARTICLE_ID }] }]);
    expect(signals()).toMatchObject([{ source_id: OTHER_ARTICLE_ID }]);
    const rec = next.body.recommendations[0];
    const converted = await callAction(actions, 'insightRecAdoptConvert', {
      user: { id: 20 }, body: { id: rec.id, expected_lock_version: rec.lock_version },
    });
    expect(converted.status).toBe(200);
    expect(converted.body).toMatchObject({ target_type: 'tech_trl' });
    const outbound = JSON.stringify([first.body, list.body, stats.body, sync.body, converted.body, next.body]);
    const finalStored = JSON.stringify([...db._tables.values()]);
    for (const forbidden of [title, summary, person]) {
      expect(outbound).not.toContain(forbidden);
      expect(firstStored).not.toContain(forbidden);
      expect(finalStored).not.toContain(forbidden);
    }
  });

  it('derives only closed news codes, with boundaries and precedence for explicit codes', () => {
    const fields = { id: ARTICLE_ID, siteUrl: `/items/${ARTICLE_ID}`, category: 'tech' };
    const cases = [
      ['MEMS / 微机电 / 光学阵列', ['sensor_array']],
      ['Ultrasonic and 光谱', ['spectral']],
      ['防护 / 本安 / ATEX / IECEx', ['ex_proof']],
      ['缺陷 and partial discharge', ['pd_detection']],
      ['边缘 AI / 波形 / 深度学习 / deep learning', ['edge_ai_dsp']],
      ['红外 thermal imaging', ['thermal_imaging']],
      ['LoRa 无线传感', ['low_power_wireless_sensor']],
      ['MEMSfake, xATEX42, infraredish and technology news', []],
    ];
    for (const [summary, techCodes] of cases) {
      expect(normalizeStructuredSignal('news', { ...fields, summary })?.tech_codes).toEqual(techCodes);
    }
    expect(normalizeStructuredSignal('news', {
      ...fields, tech_codes: ['edge_ai_measurement'], title: '红外和 MEMS',
    })?.tech_codes).toEqual(['edge_ai_measurement']);
  });

  it('keeps market scenarios and exhibition signals without treating tender prose as certification data', async () => {
    const deps = mockDataApi({
      tenders: [
        { id: ARTICLE_ID, region: 'domestic', title: '储能系统传感设备采购', requirement: '必须取得 IECEx 与 ATEX 防护认证，设备须满足 IP67',
          applications: ['A7.6'], industries: ['I5.4'], url: 'https://example.org/bids/assessment' },
        { id: OTHER_ARTICLE_ID, region: 'domestic', title: '实施设备采购', requirement: null,
          applications: ['A7.3'], url: 'https://example.org/bids/notice' },
        { id: 'TND-14', region: 'overseas', title: '设备采购', requirement: '本次采购不要求 ATEX 认证。',
          cert_codes: ['FCC'], contacts: [{ name: '虚构联系人', role: 'ATEX', phone: null }] },
      ],
      exhibitions: [{ id: 'hannover-messe-2027', nameZh: '工位巡检与红外热成像展',
        nameEn: 'Industrial inspection and thermal imaging', shortName: 'IECEx forum', lines: ['L2'],
        website: 'https://example.org/expo', applications: ['A7.6'], industries: ['I4.4'] }],
    });
    const [tenders, exhibitions] = await Promise.all([
      fetchInsightDataSection('tenders', {}, deps), fetchInsightDataSection('exhibitions', {}, deps),
    ]);
    expect(tenders.items).toMatchObject([
      { scenario: 'energy_storage', cert_codes: [], tech_codes: [] },
      { scenario: 'spectral_detection', cert_codes: [] },
      { scenario: null, cert_codes: ['FCC'], tech_codes: [] },
    ]);
    expect(exhibitions.items).toMatchObject([
      { scenario: 'industrial_monitoring', cert_codes: ['IECEx'], tech_codes: ['ex_proof', 'thermal_imaging'] },
    ]);
    expect(JSON.stringify([tenders, exhibitions])).not.toMatch(/储能系统传感设备采购|认证，IP67|IECEx forum|虚构联系人/);
    const db = createMockDb({ userRoles: [{ userId: 20, roleName: 'rd_builder' }] });
    const result = await callAction(createInsightActionsActions(db, deps), 'insightRecsGenerate', {
      user: { id: 20 }, body: { sections: ['tenders', 'exhibitions'] },
    });
    expect(result.status).toBe(200);
    const generated = result.body.recommendations;
    expect(generated.filter((row: { rec_type: string }) => row.rec_type === 'tech_preresearch')).toHaveLength(2);
    expect(generated.filter((row: { rec_type: string }) => row.rec_type === 'tender_compliance')).toMatchObject([
      { title: '招标认证缺口响应：FCC', evidence_json: [{ section: 'tenders' }] },
    ]);
  });

  it.each([
    { title: 'ATEX certification is mandatory.' },
    { summary: 'The equipment must hold IECEx certification.' },
    { requirement: 'ATEX certification remains voluntary and the user manual is required.' },
    { requirement: 'The user manual is required and ATEX certification remains voluntary.' },
    { requirement: 'ATEX 认证供参考并须提交使用说明书。' },
    { requirement: '本次采购明确不要求 ATEX 认证。' },
    { requirement: 'ATEX certification is recommended and a user manual is required.' },
    { requirement: 'A user manual is required and ATEX certification is available on request.' },
    { requirement: 'The supplier must provide a user manual and a copy of the ATEX certificate.' },
    { requirement: '供应商必须提供说明书和有效的 ATEX 认证证书。' },
    { requirement: 'ATEX certification is required.', cert_codes: [] },
    { requirement: 'ATEX certification is required.', certifications: ['Must hold ATEX', { code: 'IECEx' }] },
  ])('ignores unstructured tender certification claims %#', async (fields) => {
    const db = createMockDb({ userRoles: [{ userId: 20, roleName: 'rd_builder' }] });
    const actions = createInsightActionsActions(db, mockDataApi({
      tenders: [{ id: ARTICLE_ID, scenario_key: 'industrial_monitoring', url: 'https://example.org/bids/assessment', ...fields }],
    }));
    const result = await callAction(actions, 'insightRecsGenerate', {
      user: { id: 20 }, body: { sections: ['tenders'] },
    });
    expect(result.status).toBe(200);
    expect(db._tables.get('rd_insight_sync_watermarks')[0].pending_signals_json).toMatchObject([
      { source_id: ARTICLE_ID, scenario: 'industrial_monitoring', cert_codes: [] },
    ]);
    expect(db._tables.get('rd_insight_recommendations')).toEqual([]);
    expect(result.body.recommendations).toEqual([]);
  });

  it.each(['cert_codes', 'certifications', 'required_certs', 'cert_requirements', 'certRequirements'])(
    'generates one ATEX P0 card from the structured %s field', async (field) => {
      const db = createMockDb({ userRoles: [{ userId: 20, roleName: 'rd_builder' }] });
      const actions = createInsightActionsActions(db, mockDataApi({
        tenders: [{ id: ARTICLE_ID, [field]: [' atex ', 'ATEX', 'Must hold IECEx'],
          requirement: 'IECEx is mandatory.', url: 'https://example.org/bids/assessment' }],
      }));
      const result = await callAction(actions, 'insightRecsGenerate', {
        user: { id: 20 }, body: { sections: ['tenders'] },
      });
      expect(result.status).toBe(200);
      expect(db._tables.get('rd_insight_sync_watermarks')[0].pending_signals_json).toMatchObject([
        { source_id: ARTICLE_ID, cert_codes: ['ATEX'], cert_codes_origin: 'upstream_structured' },
      ]);
      const expected = [{ rec_type: 'tender_compliance', priority: 'P0', title: '招标认证缺口响应：ATEX' }];
      expect(db._tables.get('rd_insight_recommendations')).toMatchObject(expected);
      expect(result.body.recommendations).toMatchObject(expected);
    },
  );

  it('ignores legacy tender codes and local prose while retaining verified requirements on an empty delta', async () => {
    const db = createMockDb({
      userRoles: [{ userId: 20, roleName: 'rd_builder' }],
      seedTables: {
        rd_insight_sync_watermarks: [{ section: 'tenders', pending_signals_json: [
          { section: 'tenders', source_id: 'TND-31', scenario: 'wind_monitoring', cert_codes: ['IECEx'] },
        ] }],
        rd_intel_signals: [{ id: 41, source_url: 'https://example.org/news/regulation',
          category: 'cert_regulation', title: 'ATEX 与 IECEx 法规动态' }],
      },
    });
    const req = { user: { id: 20 }, body: { sections: ['tenders'] } };
    const first = await callAction(createInsightActionsActions(db, mockDataApi({
      tenders: [{ id: 'TND-32', cert_codes: ['ATEX'] }],
    })), 'insightRecsGenerate', req);
    const next = await callAction(createInsightActionsActions({ ...db }, mockDataApi({ tenders: [] })),
      'insightRecsGenerate', req);
    expect(first.status).toBe(200);
    expect(next.status).toBe(200);
    const expected = [{ rec_type: 'tender_compliance', priority: 'P0', title: '招标认证缺口响应：ATEX' }];
    expect(first.body.recommendations).toMatchObject(expected);
    expect(next.body.recommendations).toMatchObject(expected);
    expect(db._tables.get('rd_insight_recommendations')).toMatchObject(expected);
    expect(db._tables.get('rd_insight_sync_watermarks')[0].pending_signals_json).toMatchObject([
      { source_id: 'TND-31', scenario: 'wind_monitoring', cert_codes: [] },
      { source_id: 'TND-32', cert_codes: ['ATEX'], cert_codes_origin: 'upstream_structured' },
    ]);
  });

  it('uses the unpaginated taxonomy snapshot contract and validates each category of ID', async () => {
    const response = {
      productLines: [{ id: 'L1' }], productFamilies: [{ id: 'DA.02' }],
      segments: [{ id: 'SM-A1_1-I10_1' }], industries: [{ id: 'I10.1' }], applications: [{ id: 'A7.5' }],
      asOf: AS_OF,
    };
    const result = await fetchInsightDataSection('taxonomy', { cursor: 'old', updatedSince: AS_OF, limit: 1 }, {
      ...mockDataApi({}),
      fetchImpl: async (input) => {
        const url = new URL(String(input));
        expect(url.pathname).toBe('/api/data/v1/taxonomy');
        expect(url.search).toBe('');
        return Response.json(response);
      },
    });
    expect(result).toMatchObject({ fetchedCount: 5, nextCursor: null, asOf: AS_OF });
    expect(result.items.map(({ source_id, source_url }) => [source_id, source_url])).toEqual([
      ['L1', null], ['DA.02', null], ['SM-A1_1-I10_1', null], ['I10.1', null], ['A7.5', null],
    ]);
  });
});
