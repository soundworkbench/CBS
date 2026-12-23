import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import {
  buildInsightDataSubpathUrl,
  createInsightActionsActions,
  fetchInsightDataSection,
  INSIGHT_ACTIONS_ACTION_NAMES,
  normalizeInsightDataApiBaseUrl,
  mapRecommendationRow,
  sanitizeUpstreamRows,
  type DataApiClientDeps,
} from '../src/server/insight-actions/index';
import { readSourceId } from '../src/server/insight-actions/evidence-locators';
import { escapeCsvFormulaCell } from '../src/server/plm/p2p3-common';
import { callAction, createMockDb, mockDataApi } from './insight-actions-test-fixtures';

afterEach(() => vi.unstubAllEnvs());

describe('Insight Actions security and transport', () => {
  it('normalizes INSIGHT_CENTER_DATA_API_URL with or without /api/data/v1 suffix and never duplicates prefix', () => {
    expect(normalizeInsightDataApiBaseUrl('https://insights.example.com')).toBe(
      'https://insights.example.com/api/data/v1',
    );
    expect(() => normalizeInsightDataApiBaseUrl('https://insights.example.com///')).toThrow();
    expect(normalizeInsightDataApiBaseUrl('https://insights.example.com/api/data/v1')).toBe(
      'https://insights.example.com/api/data/v1',
    );
    expect(() => normalizeInsightDataApiBaseUrl('https://insights.example.com/api/data/v1/')).toThrow();
    expect(
      buildInsightDataSubpathUrl('https://insights.example.com/api/data/v1', '/tenders/'),
    ).toBe('https://insights.example.com/api/data/v1/tenders');
    expect(
      buildInsightDataSubpathUrl('https://insights.example.com', 'news'),
    ).toBe('https://insights.example.com/api/data/v1/news');
  });

  it('enforces DB-only fail-closed RBAC: 401 for anonymous/guest, 403 for readonly/root/forged X-Role, zero-PII role titles', async () => {
    const db = createMockDb({
      userRoles: [
        { userId: 10, roleName: 'rd_viewer' },
        { userId: 11, roleName: 'mcp_readonly' },
        { userId: 12, roleName: 'root' },
        { userId: 14, roleName: 'rd_member' },
        { userId: 13, roleName: 'guest' },
        { userId: 20, roleName: 'rd_builder' },
      ],
    });
    const actions = createInsightActionsActions(db, mockDataApi({
      products: [{
        source_id: 'PRD-1',
        title: '竞品 256 通道光学相机',
        productLine: 'IM',
        competitorHighlight: '256 通道',
        url: 'https://insights.example.com/products/models/PRD-1',
      }],
    }));

    // Anonymous -> 401
    expect((await callAction(actions, 'insightRecsList', { user: null })).status).toBe(401);
    expect((await callAction(actions, 'insightRecsGenerate', { user: null })).status).toBe(401);

    // Guest user / guest DB role -> 401
    expect(
      (await callAction(actions, 'insightRecsList', { user: { id: 99, isGuest: true } })).status,
    ).toBe(401);
    expect(
      (await callAction(actions, 'insightSyncStatus', { user: { id: 13, username: 'u13' } })).status,
    ).toBe(401);

    // Read-only / root roles: 200 on reads, 403 on writes even with forged X-Role: admin
    for (const uid of [10, 11, 12, 14]) {
      expect((await callAction(actions, 'insightRecsList', { user: { id: uid } })).status).toBe(200);
      expect((await callAction(actions, 'insightRecStats', { user: { id: uid } })).status).toBe(200);
      expect((await callAction(actions, 'insightSyncStatus', { user: { id: uid } })).status).toBe(200);

      const writeRes = await callAction(actions, 'insightRecsGenerate', {
        user: { id: uid, roles: ['admin'] },
        headers: { 'x-role': 'admin' },
        state: { currentRole: 'admin' },
        body: { useLocalOnly: true },
      });
      expect(writeRes.status).toBe(403);
    }

    // Missing DB roles table fails closed on write (403)
    const noRolesDb = createMockDb({ omitRolesCollection: true });
    const noRolesActions = createInsightActionsActions(noRolesDb, { env: {} });
    const failClosedRes = await callAction(noRolesActions, 'insightRecsGenerate', {
      user: { id: 20, roles: ['rd_builder'] },
      headers: { 'x-role': 'rd_builder' },
      body: { useLocalOnly: true },
    });
    expect(failClosedRes.status).toBe(403);

    // Authorized rd_builder writes cleanly and derives zero-PII role title
    const okGen = await callAction(actions, 'insightRecsGenerate', {
      user: { id: 20, nickname: 'personal@example.com ' + ['138', '0000', '8000'].join('') + '' },

    });
    expect(okGen.status).toBe(200);
    const rec = okGen.body.recommendations[0];
    const snoozeRes = await callAction(actions, 'insightRecSnooze', {
      user: { id: 20, nickname: 'personal@example.com ' + ['138', '0000', '8000'].join('') + '' },
      body: { id: rec.id, expected_lock_version: rec.lock_version },
    });
    expect(snoozeRes.status).toBe(200);
    expect(snoozeRes.body.decided_by_name).toBe('研发架构师');
    expect(snoozeRes.body.decided_by_name).not.toContain('@');
  });

  it('hard-blocks people section, strips tenders.contacts PII, rejects formula injection, enforces SSRF/redirect/token header', async () => {
    const fetchSpy = vi.fn();
    const deps: DataApiClientDeps = {
      fetchImpl: fetchSpy as any,
      dnsLookup: async () => [{ address: '203.0.113.10', family: 4 }],
      env: {
        INSIGHT_CENTER_DATA_API_URL: 'https://insights.example.com/api/data/v1',
        INSIGHT_CENTER_DATA_API_TOKEN: 'test-insight-readonly-secret',
      },
    };

    // 1. Hard block people
    await expect(fetchInsightDataSection('people', {}, deps)).rejects.toMatchObject({
      status: 400,
      code: 'FORBIDDEN_INSIGHT_SECTION',
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. SSRF private DNS rebinding blocked
    await expect(
      fetchInsightDataSection('tenders', {}, {
        ...deps,
        dnsLookup: async () => [{ address: [10, 0,0, 203].join('.'), family: 4 }],
      }),
    ).rejects.toMatchObject({ status: 400, code: 'SSRF_DNS_REBIND_BLOCKED' });

    // 3. 3xx redirect blocked (prevents Bearer token leak)
    const redirectDeps: DataApiClientDeps = {
      ...deps,
      fetchImpl: (async () => new Response('', { status: 302, headers: { location: 'https://evil.example' } })) as any,
    };
    await expect(fetchInsightDataSection('tenders', {}, redirectDeps)).rejects.toMatchObject({
      status: 502,
      code: 'SSRF_REDIRECT_BLOCKED',
    });

    // 4. Bearer token sent ONLY in Authorization header, never in URL; contacts stripped
    let capturedUrl = '';
    let capturedAuth = '';
    const okDeps: DataApiClientDeps = {
      ...deps,
      fetchImpl: (async (url: any, init: any) => {
        capturedUrl = String(url);
        capturedAuth = String(init?.headers?.Authorization ?? '');
        return new Response(
          JSON.stringify({
            items: [
              {
                id: 'TND-100',
                title: '化工厂区防护光学成像仪招标',
                summary: '需 ATEX 防护认证，咨询联系 fixture@example.org ' + ['139', '0000', '5678'].join('') + '',
                contacts: [{ name: '某联系人', phone: ['139', '0000', '5678'].join(''), email: 'fixture@example.org' }],
                contact_phone: ['139', '0000', '5678'].join(''),
                url: 'https://insights.example.com/tenders/TND-100',
              },
            ],
            nextCursor: 'cur-2',
            asOf: '2026-12-10T00:00:00Z',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }) as any,
    };

    const res = await fetchInsightDataSection('tenders', {}, okDeps);
    expect(capturedUrl).toBe('https://insights.example.com/api/data/v1/tenders');
    expect(capturedUrl).not.toContain('test-insight-readonly-secret');
    expect(capturedAuth).toBe('Bearer test-insight-readonly-secret');
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).not.toHaveProperty('contacts');
    expect(res.items[0]).not.toHaveProperty('contact_phone');
    expect(JSON.stringify(res.items[0])).not.toContain(['139', '0000', '5678'].join(''));
    expect(JSON.stringify(res.items[0])).not.toContain('fixture@example.org');

    // 5. Formula injection rejected
    expect(() =>
      sanitizeUpstreamRows([{ id: 'x1', title: '=CMD("calc")' }], 'test'),
    ).toThrow(/公式注入/);
  });

  it.each([
    '-20℃~+60℃', '-40°C to +85°C', '+24V', '±5%', '-3dB', '-10 ~ +50℃', '+3.3V~+5V',
    '-20 - +50 ℃', '-20 - +70 ℃', '-40 °F - -10 °F',
    '设备说明支持 hyperlink、webservice 和 command 字段', 'CMD 状态和 PowerShell 文档',
  ])('accepts product engineering text (%j)', async (spec) => {
    const deps = mockDataApi({ products: [{ id: 'PRD-1', spec }] });
    const result = await fetchInsightDataSection('products', {}, deps);
    expect(result.items.map(({ source_id }) => source_id)).toEqual(['PRD-1']);
  });

  it('keeps signed engineering quantities escaped in CSV exports', () => {
    expect(['+24V', '-3dB'].map(escapeCsvFormulaCell)).toEqual(["'+24V", "'-3dB"]);
  });

  it.each(['=CMD|example', '+SUM(A1:A2)', '@SUM(1+1)', '+CMD|/C calc', '-SUM(A1)', '+A1',
    '+HYPERLINK(A1)', '+1+1', '-1 * 2', '+1/2', '+24V WEBSERVICE(A1)', '+1|CMD',
    '-CMD|fixture', '-SUM(1,2)', '-1-HYPERLINK(A1)', '-20 - SUM(1,2)',
    '-20 - HYPERLINK("https://other.example.org","y")', '-1-2', '-20 - +50%', '-1e-2-3e-4',
    '-1%%-2', '-20 - +50%%', '-1%/TRUE - 2', '\n-20 - +50 ℃', '-20 - +50 ℃\n',
    '\t-3dB', '\r+24V', '\u200B@SUM(1)'])('rejects a formula in a product spec (%j)', async (spec) => {
    const deps = mockDataApi({ products: [{ id: 'PRD-1', spec }] });
    await expect(fetchInsightDataSection('products', {}, deps)).rejects.toMatchObject({
      status: 400, code: 'FORMULA_INJECTION_DETECTED',
    });
  });

  it.each([
    'HYPERLINK', 'WEBSERVICE', 'IMPORTXML', 'IMPORTDATA', 'IMPORTFEED', 'IMPORTHTML', 'IMPORTRANGE',
  ].flatMap((name) => [`=${name}(A1)`, `${name.toLowerCase()} \t(A1)`]))(
    'rejects function calls in product values and keys (%j)', async (formula) => {
      for (const row of [{ id: 'PRD-1', spec: formula }, { id: 'PRD-1', [formula]: 'fixture' }]) {
        await expect(fetchInsightDataSection('products', {}, mockDataApi({ products: [row] }))).rejects.toMatchObject({
          status: 400, code: 'FORMULA_INJECTION_DETECTED',
        });
      }
    },
  );

  it.each(['CMD | fixture', 'sample: powershell| fixture', 'MsHtA\t|fixture', 'WSCRIPT |fixture'])(
    'rejects bare command pipes in product values and keys (%j)', async (formula) => {
      for (const row of [{ id: 'PRD-1', spec: formula }, { id: 'PRD-1', [formula]: 'fixture' }]) {
        await expect(fetchInsightDataSection('products', {}, mockDataApi({ products: [row] }))).rejects.toMatchObject({
          status: 400, code: 'FORMULA_INJECTION_DETECTED',
        });
      }
    },
  );

  it('rejects formula calls in nested keys and keeps signed numeric keys guarded', async () => {
    for (const key of ['IMPORTDATA (A1)', '+24V']) {
      const deps = mockDataApi({ products: [{ id: 'PRD-1', specs: [{ [key]: 'fixture' }] }] });
      await expect(fetchInsightDataSection('products', {}, deps)).rejects.toMatchObject({
        status: 400, code: 'FORMULA_INJECTION_DETECTED',
      });
    }
  });

  it('fails closed for all eight actions when the role query fails or only the session claims a role', async () => {
    const db = createMockDb();
    const actions = createInsightActionsActions(db, { env: {} });
    const roles = db.getCollection('rolesUsers').model;
    const lookup = vi.spyOn(roles, 'findAll');
    const session = {
      user: { id: 17, roles: ['rd_builder'] },
      state: { currentRole: 'admin' },
      headers: { 'x-role': 'admin' },
    };
    for (const name of INSIGHT_ACTIONS_ACTION_NAMES) {
      expect((await callAction(actions, name, session)).status).toBe(403);
    }
    lookup.mockRejectedValue(new Error('database unavailable'));
    for (const name of INSIGHT_ACTIONS_ACTION_NAMES) {
      expect((await callAction(actions, name, session)).status).toBe(503);
    }
  });

  it('discards HTTP evidence overrides and upstream rows missing a source ID or public original link', async () => {
    const db = createMockDb({ userRoles: [{ userId: 20, roleName: 'rd_builder' }] });
    const fake = { source_id: 'forged', title: '伪造线索', competitorHighlight: '未经核验',
      url: 'https://example.org/products/forged' };
    const deps = mockDataApi({ products: [
      { title: '缺少来源编号', competitorHighlight: '256 通道', url: 'https://example.org/products/x' },
      { ...fake, source_id: 'PRD-404', url: null },
      { ...fake, source_id: 'PRD-405', url: 'https://127.0.0.1/products/internal' },
      { ...fake, source_id: 'PRD-406', url: 'https://example.org/%2570eople/one' },
    ] });
    const fetcher = vi.spyOn(deps, 'fetchImpl');
    const actions = createInsightActionsActions(db, deps);
    const result = await callAction(actions, 'insightRecsGenerate', {
      user: { id: 20 },
      body: { sections: ['products'], maxPages: 1, injectedUpstream: { products: [fake] }, useLocalOnly: true },
    });
    expect(result.status).toBe(200);
    expect(result.body.recommendations).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toMatch(/\/products$/);
    expect(db._tables.get('rd_insight_recommendations') ?? []).toEqual([]);
  });

  it('projects legacy records and blocks sensitive decision inputs without echoing them', async () => {
    const email = 'private-fixture@example.com';
    const nationalId = ['0000', '0019990101', '000X'].join('');
    const mobile = '139 0000 0000';
    const feishu = ['ou', 'fixture0000re00'].join('_');
    const hiddenName = 'PERSON_FIXTURE';
    const dirty = `${email} ${nationalId} ${mobile} ${feishu} 姓名：${hiddenName}`;
    const db = createMockDb({
      userRoles: [{ userId: 20, roleName: 'rd_builder' }],
      seedTables: {
        rd_insight_recommendations: [{
          id: 51, rec_type: 'product_upgrade', status: 'open', lock_version: 1,
          rec_code: 'REC-051', dedup_key: `product_upgrade:${dirty}:5123456789abcdef`,
          title: dirty, rationale: dirty, recommended_action: dirty, target_model_or_sap: email,
          decision_reason: hiddenName, decided_by_user_id: feishu, decided_by_name: hiddenName,
          updated_at: dirty,
          evidence_json: [
            { section: 'products', entityId: 'PRD-1', title: dirty, owner_name: hiddenName,
              url: 'https://example.org/products/PRD-1' },
            { section: 'people', entityId: 'PRD-2', title: hiddenName, url: 'https://example.org/a/PRD-2' },
          ],
          comparison_json: { summary: dirty, 姓名: hiddenName,
            gapMetrics: [{ metric: '范围', competitor: dirty, reference: '128', contact: hiddenName }] },
        }],
        rd_insight_sync_watermarks: [{
          section: 'products', cursor_value: 'old-opaque-cursor', last_as_of: dirty, last_error: dirty,
        }],
      },
    });
    const actions = createInsightActionsActions(db, { env: {} });
    const user = { id: 20 };
    const row = mapRecommendationRow(db._tables.get('rd_insight_recommendations')[0]);
    const list = await callAction(actions, 'insightRecsList', { user });
    expect(list.body.rows).toEqual([row]);
    expect(row).toMatchObject({ dedup_key: '5123456789abcdef', decided_by_name: null,
      decided_by_user_id: null, decision_reason: null, target_model_or_sap: null });
    expect(row.evidence_json).toHaveLength(1);
    expect(row.evidence_json[0]).not.toHaveProperty('owner_name');

    const status = await callAction(actions, 'insightSyncStatus', { user });
    expect(status.body.watermarks[0]).not.toHaveProperty('cursor_value');
    expect(JSON.stringify(status.body)).not.toContain('old-opaque-cursor');
    expect(status.body.watermarks[0].last_as_of).toBeNull();

    for (const decision_reason of [email, nationalId, mobile, feishu, `姓名：${hiddenName}`]) {
      const response = await callAction(actions, 'insightRecDismiss', {
        user, body: { id: 51, expected_lock_version: 1, decision_reason },
      });
      expect(response.status).toBe(400);
      expect(JSON.stringify(response.rawBody)).not.toContain(decision_reason);
    }
    const dismissed = await callAction(actions, 'insightRecDismiss', {
      user, body: { id: 51, expected_lock_version: 1, decision_reason: hiddenName },
    });
    expect(dismissed.status).toBe(200);
    expect(db._tables.get('rd_insight_recommendations')[0].decision_reason).toBe('已忽略，待后续评估');
    for (const value of [email, nationalId, mobile, feishu, hiddenName]) {
      expect(JSON.stringify([row, status.body, dismissed.body])).not.toContain(value);
    }
  });

  it('strips person fields and truncates deeply nested payloads before any output', () => {
    const person = 'PERSON_FIXTURE';
    const deep = Array.from({ length: 19 }).reduce((child) => ({ nested: child }), { value: person });
    const [row] = sanitizeUpstreamRows([{
      contacts: [{ name: person }], contact: person, owner_name: person, 姓名: person, 联系人: person,
      deep, title: '硬件规格',
    }], 'test');
    expect(Object.keys(row)).toEqual(['deep', 'title']);
    expect(JSON.stringify(row)).not.toContain(person);
  });

  it('blocks encoded people paths, off-prefix bases, non-exact hosts and production loopback before transport', async () => {
    const deps = mockDataApi({});
    const fetcher = vi.spyOn(deps, 'fetchImpl');
    vi.stubEnv('NODE_ENV', 'production');
    for (const [baseUrl, code] of [
      ['https://insights.example.com/%252570eople/api/data/v1', 'FORBIDDEN_INSIGHT_SECTION'],
      ['https://insights.example.com/api%252fpeople%252fdata/v1', 'FORBIDDEN_INSIGHT_SECTION'],
      ['https://insights.example.com/other/api/data/v1', 'SSRF_ENDPOINT_BLOCKED'],
      ['https://insights.example.com/other/../api/data/v1', 'SSRF_ENDPOINT_BLOCKED'],
      ['https://a.insights.example.com', 'SSRF_HOST_NOT_ALLOWED'],
      ['https://insights.example.com.example.org', 'SSRF_HOST_NOT_ALLOWED'],
      ['http://127.0.0.1:8443', 'SSRF_HOST_NOT_ALLOWED'],
    ]) {
      await expect(fetchInsightDataSection('news', {}, {
        ...deps,
        env: { ...deps.env, INSIGHT_CENTER_DATA_API_URL: baseUrl, INSIGHT_CENTER_ALLOW_LOCALHOST: 'true' },
      })).rejects.toMatchObject({ code });
    }
    expect(fetcher).not.toHaveBeenCalled();
    await expect(fetchInsightDataSection('news', {}, {
      ...deps, env: { ...deps.env, INSIGHT_CENTER_DATA_API_URL: 'https://insights.example.org' },
    })).resolves.toMatchObject({ section: 'news' });
  });

  it('includes DNS and streaming in one deadline and rejects unsafe next cursors', async () => {
    const deps = mockDataApi({});
    const fetcher = vi.spyOn(deps, 'fetchImpl');
    const never = new Promise<never>(() => {});
    await expect(fetchInsightDataSection('news', {}, {
      ...deps, timeoutMs: 15, dnsLookup: () => never,
    })).rejects.toMatchObject({ code: 'UPSTREAM_TIMEOUT' });
    expect(fetcher).not.toHaveBeenCalled();

    await expect(fetchInsightDataSection('news', {}, {
      ...deps, timeoutMs: 20, fetchImpl: async () => new Response(new ReadableStream({ pull: () => never })),
    })).rejects.toMatchObject({ code: 'UPSTREAM_TIMEOUT' });
    await expect(fetchInsightDataSection('news', {}, {
      ...deps, fetchImpl: async () => Response.json({ items: [], nextCursor: 'cursor@example.com' }),
    })).rejects.toMatchObject({ code: 'UPSTREAM_INVALID_CURSOR' });
  });

  it('builds cards from structured facts and projects historical or live personal names out of every response', async () => {
    const person = '王小明';
    const narrative = `${person}发布新一代光学成像仪`;
    const product = { source_id: '42', title: narrative, summary: narrative, description: narrative,
      vendor: person, product_line: 'IM', source_url: 'https://example.org/products/42',
      targetModelOrSap: person, gapMetrics: [{ metric: person, competitor: '256' }],
      competitorHighlight: narrative };
    const tender = { source_id: 'TND-42', title: narrative, summary: narrative, description: narrative,
      application: 'energy_storage', certRequirements: ['ATEX', narrative],
      source_url: 'https://example.org/tenders/TND-42' };
    const db = createMockDb({
      userRoles: [{ userId: 20, roleName: 'rd_builder' }, { userId: 21, roleName: 'rd_viewer' }],
      seedTables: {
        rd_intel_signals: [{
          signal_code: 'INT-42', category: 'competitor_move', weighted_score: 80,
          title: narrative, summary: narrative, source_url: 'https://example.org/news/INT-42',
        }],
        rd_insight_recommendations: [{
          id: 99, rec_type: 'product_upgrade', status: 'open', lock_version: 1, rec_code: 'REC-099',
          title: narrative, rationale: narrative, recommended_action: narrative,
          target_model_or_sap: person, comparison_json: { summary: narrative, competitorHighlight: narrative },
          evidence_json: [{ section: 'products', entityId: '99', title: narrative, snippet: narrative,
            url: 'https://insights.example.com/products/models/99' }],
        }],
      },
    });
    const actions = createInsightActionsActions(db, mockDataApi({
      products: [product, { ...product, source_id: '43',
        source_url: `https://example.org/products/${encodeURIComponent(person)}` }],
      tenders: [tender],
    }));
    const user = { id: 20 };
    const generated = await callAction(actions, 'insightRecsGenerate', { user });
    expect(generated.status).toBe(200);
    const upgrade = generated.body.recommendations.find((row: any) => row.rec_type === 'product_upgrade');
    expect(upgrade.evidence_json).toMatchObject([{ entityId: '42', title: '公开竞品产品线索' }]);
    expect(generated.body.recommendations).toEqual(expect.arrayContaining([
      expect.objectContaining({ rec_type: 'tender_compliance', title: expect.stringContaining('ATEX') }),
      expect.objectContaining({ rec_type: 'new_charter' }),
    ]));
    expect(generated.body.recommendations.flatMap((row: any) => row.evidence_json)).toContainEqual(
      expect.objectContaining({ entityId: '43', url: 'https://insights.example.com/products/models/43' }),
    );

    const listed = await callAction(actions, 'insightRecsList', { user: { id: 21 } });
    const legacy = listed.body.rows.find((row: any) => row.id === 99);
    expect(legacy.evidence_json).toMatchObject([{ entityId: '99', title: '公开竞品产品线索' }]);
    expect(legacy.evidence_json[0]).not.toHaveProperty('snippet');
    const converted = [];
    for (const card of [upgrade, legacy]) {
      const result = await callAction(actions, 'insightRecAdoptConvert', {
        user, body: { id: card.id, expected_lock_version: card.lock_version },
      });
      expect(result.status).toBe(200);
      converted.push(result.body);
    }

    const newRecommendations = db._tables.get('rd_insight_recommendations').filter((row: any) => row.id !== 99);
    const newTargets = db._tables.get('rd_plm_requirements');
    const checkpoints = db._tables.get('rd_insight_sync_watermarks');
    for (const value of [generated.body, listed.body, converted, newRecommendations, newTargets, checkpoints]) {
      expect(JSON.stringify(value)).not.toContain(person);
    }
    expect(newTargets).toHaveLength(2);
  });

  it('stores only opaque source IDs and canonical links, including after projecting legacy RTM evidence', async () => {
    for (const id of ['124', 'TND-1234', 'PRD_2026_81', 'b17858fd-05ea-43ef-9f94-565f8d441310']) {
      expect(readSourceId(id)).toBe(id);
    }
    for (const id of ['john-doe-2026', 'alice_wang_01', 'PR-王小明-2026', 'PR1', 'PRD-1-2', 'PRD-1\n', ' PRD-1', 'JOHN-123', 'AVERY-125', 'FILL-123']) {
      expect(readSourceId(id)).toBeNull();
    }

    for (const id of [
      'overseas:ted:30001',
      'overseas:ted:notice:30001-2026',
      'overseas:usaspending:CONT_AWD_REVIEW-1',
      'overseas:pncp:' + '01234567890000' + '-1-42/2026',
      'overseas:find-a-tender:ocds-h6vhtk-001',
      'overseas:secop-ii:CO1.NTC.500',
      'overseas:jetro:/gov_procurement/jp/articles/1234/2026.html',
    ]) expect(readSourceId(id, 'tenders')).toBe(id);
    for (const id of [
      'catalog:SYNTH-1', 'catalog:cn:263468', 'catalog:en:270307',
      'catalog:jbrain:PRD-01-004', 'catalog:payload:1', 'competitor:CP-L-CARD-E502',
      `collector:${'a'.repeat(64)}`,
    ]) expect(readSourceId(id, 'products')).toBe(id);
    expect(readSourceId('C-HBK', 'companies')).toBe('C-HBK');
    expect(readSourceId('catalog:SYNTH-1', 'tenders')).toBeNull();
    expect(readSourceId('catalog:', 'products')).toBeNull();
    expect(readSourceId('overseas:john:302', 'tenders')).toBeNull();
    expect(readSourceId('overseas:ted:302', 'products')).toBeNull();
    expect(readSourceId('NEWS-123', 'products')).toBeNull();

    const personSlug = 'john-doe-2026';
    const personAsPrefix = 'AVERY-125';
    const dirtyLink = `https://example.org/articles/${personSlug}?id=${personSlug}`;
    const originalLocator = 'https://insights.example.org/api/data/v1/products/71';
    const db = createMockDb({
      userRoles: [{ userId: 20, roleName: 'rd_builder' }, { userId: 21, roleName: 'rd_viewer' }],
      seedTables: { rd_insight_recommendations: [{
        id: 99, rec_type: 'product_upgrade', status: 'open', lock_version: 1, rec_code: 'REC-099',
        evidence_json: [
          { section: 'products', entityId: personSlug, url: originalLocator },
          { section: 'products', entityId: personAsPrefix, url: originalLocator },
          { section: 'products', entityId: 'PRD-70', url: dirtyLink },
          { section: 'products', entityId: '71', url: originalLocator },
        ],
      }] },
    });
    const actions = createInsightActionsActions(db, mockDataApi({ products: [
      { source_id: '72', source_url: dirtyLink, product_line: 'IM' },
      { source_id: personSlug, source_url: originalLocator, product_line: 'IM' },
      { source_id: personAsPrefix, source_url: originalLocator, product_line: 'IM' },
    ] }));
    const user = { id: 20 };
    const generated = await callAction(actions, 'insightRecsGenerate', { user });
    expect(generated.status).toBe(200);
    expect(generated.body.recommendations).toHaveLength(1);
    const [suggestion] = generated.body.recommendations;
    const canonical = 'https://insights.example.com/products/models/72';
    expect(suggestion.evidence_json).toMatchObject([{ entityId: '72', url: canonical }]);
    const buffer = db._tables.get('rd_insight_sync_watermarks').find((row: any) => row.section === 'products');
    expect(buffer.pending_signals_json).toMatchObject([{ source_id: '72', source_url: canonical }]);

    const listed = await callAction(actions, 'insightRecsList', { user: { id: 21 } });
    const legacy = listed.body.rows.find((row: any) => row.id === 99);
    const opaqueRef = expect.stringMatching(/^ref:products-[a-f0-9]{10}$/);
    expect(legacy.evidence_json).toMatchObject([
      { entityId: opaqueRef, url: null, title: '内部摘要引用' },
      { entityId: opaqueRef, url: null, title: '内部摘要引用' },
      { entityId: opaqueRef, url: null, title: '内部摘要引用' },
      { entityId: '71', url: 'https://insights.example.com/products/models/71' },
    ]);
    expect(legacy.evidence_json[0].entityId).not.toBe(legacy.evidence_json[1].entityId);

    const converted = [];
    for (const card of [suggestion, legacy]) {
      const result = await callAction(actions, 'insightRecAdoptConvert', {
        user, body: { id: card.id, expected_lock_version: card.lock_version },
      });
      expect(result.status).toBe(200);
      converted.push(result.body);
    }
    const requirements = db._tables.get('rd_plm_requirements');
    expect(requirements[0].spec_target).toContain(canonical);
    expect(requirements[1].spec_target).toContain(legacy.evidence_json[0].entityId);
    expect(requirements[1].spec_target).not.toContain(originalLocator);
    const newCards = db._tables.get('rd_insight_recommendations').filter((row: any) => row.id !== 99);
    const outputs = JSON.stringify([buffer, newCards, generated.body, listed.body, converted, requirements]);
    expect(outputs).not.toContain(personSlug);
    expect(outputs).not.toContain(personAsPrefix);
    expect(outputs).not.toContain(dirtyLink);
  });
});
