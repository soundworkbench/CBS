import { afterAll, beforeAll, expect, it } from 'vitest';
import { importCompatibility } from '../scripts/compatibility';
import { authenticate, tokenDigest } from '../src/server/mcp/access';
import { currentTargetTiers } from '../src/server/mcp/target-tiers';
import { invokeTool } from '../src/server/mcp/tools';
import { directPlanningReferences, unavailableReferences } from '../src/server/ontology';
import { annualMy, targetComparison } from '../src/server/workbench/annual-views';
import { confirmChapter } from '../src/server/workbench/annual-workspace';
import { cbb, productReference } from '../src/server/workbench/products';
import { readAnnualChapter } from '../src/server/workbench/review';
import { targets } from '../src/server/workbench/strategy';
import { createWorkbenchActions } from '../src/server/workbench/routes';
import type { McpCredential, Targets, WorkbenchApi } from '../src/shared/panels';
import { postgresFixture } from './postgres-fixture';

let fixture: Awaited<ReturnType<typeof postgresFixture>>;
let actions: ReturnType<typeof createWorkbenchActions>;
const people = new Map([['1', 'on_fixture_one'], ['2', 'on_fixture_two']]);

beforeAll(async () => {
  fixture = await postgresFixture();
  const { db, pg } = fixture;
  await pg.exec(`
    INSERT INTO planning.planning_lines (line_id, record_id, product_line_id, name, status, position)
      VALUES ('CO','PLAN-2027-CO',NULL,'公司','company',0),
        ('P1','PLAN-2027-P1','L1','甲线','active',1), ('IN','PLAN-2027-IN','L2','乙线','active',2),
        ('PX','PLAN-2027-PX','L4','丁线','active',3);
    INSERT INTO planning.plan_line_owners (product_line_id, union_id)
      VALUES ('L1','on_fixture_one'), ('L2','on_fixture_two');
    INSERT INTO planning.plan_provider_editors (provider, union_id) VALUES ('经营协同','on_fixture_one');
    INSERT INTO planning.plan_assets (kind, legacy_key, title, markdown)
      VALUES ('document','annual-guide','年度填报指引','## 阅读说明');
  `);
  const finance = { key: 'finance', columns: ['指标', '2026', '2027', '2028', '2029', '来源'],
    templateRows: [['收入·达标', '', '', '', '', ''], ['收入·挑战', '', '', '', '', ''], ['毛利 / 毛利率', '', '', '', '', '']] };
  const scorecard = { key: 'scorecard', columns: ['类别', '指标', '2026', '2027', '2028', '2029', '定义'],
    templateRows: [['财务', '收入、毛利及增长率', '', '', '', '', ''], ['财务', '新业务收入占比', '', '', '', '', '']] };
  const lineFinance = { ...finance, columns: ['指标', '2026', '2027', '同比', '2028', '同比', '2029'],
    templateRows: [['收入·达标', '', '', '', '', '', ''], ['收入·挑战', '', '', '', '', '', '']] };
  for (const [scope, section, tables] of [
    ['company', '2.1', [finance, scorecard]], ['product_line', '3.1', [lineFinance, scorecard]],
  ] as const) {
    await db.query(`INSERT INTO planning.plan_sections (scope, section_number, title, kind, stage, group_name,
      position, tables, guidance_markdown, providers, status, source_type, source_path, source_hash)
      VALUES ($1,$2,'三年目标','table','draft','目标',1,$3::text::jsonb,'指引','["经营协同"]','待填','fixture','fixture','fixture')`,
    [scope, section, JSON.stringify(tables)]);
  }
  const cells = (values: string[], offset: number, step = 1, src = 'assistant') => Object.fromEntries(
    values.map((v, index) => [offset + index * step, { v, src, by: 'private-fixture' }]),
  );
  const rows = [
    ['CO', 'company', '2.1', 0, [
      { key: 't0', cells: cells(['95', '110', '130', '160'], 1) },
      { key: 't1', cells: cells(['125', '145', '190'], 2) },
      { key: 't2', cells: cells(['32 / 34%', '40 / 36%', '48 / 37%', '62 / 39%'], 1) },
    ]],
    ['CO', 'company', '2.1', 1, [{ key: 't1', cells: cells(['12%', '13%', '15%', '16%'], 2) }]],
    ['P1', 'product_line', '3.1', 0, [
      { key: 't0', cells: cells(['50', '60', '70'], 2, 2) }, { key: 't1', cells: cells(['80', '90', '100'], 2, 2) },
    ]],
    ['IN', 'product_line', '3.1', 0, [{ key: 't0', cells: cells(['35', '40', '50'], 2, 2, 'owner') }]],
    ['PX', 'product_line', '3.1', 0, [{ key: 't0', cells: cells(['23', '30', '40'], 2, 2, 'owner') }]],
  ];
  for (const [line, scope, section, index, data] of rows) {
    await db.query(`INSERT INTO planning.plan_table_contents (line_id, scope, section_number, table_index, rows)
      VALUES ($1,$2,$3,$4,$5::text::jsonb)`, [line, scope, section, index, JSON.stringify(data)]);
  }
  const parent = 'A1|CI-auto';
  const child = 'A1.1|CI-auto';
  const rival = { company_id: 'rival', name: '在位公司', presence: 'cell', allocated_revenue_yi: 2 };
  const foundation = { waist: [{ layer: '产品平台', onsale: { summary: '甲线测量', items: [] }, planned: { summary: '', items: [] }, note: '' }] };
  await pg.exec(`
    INSERT INTO planning.plan_assets (kind, legacy_key, title, projection) VALUES
      ('compatibility','line-extra-P1','家底','${JSON.stringify({ foundation })}'),
      ('compatibility','market-cells-1','市场','${JSON.stringify({
        rows: [{ cell_key: parent, global_market_size_yi: 9, serviceable_market_size_yi: 7, our_revenue_2025_yi: 1 }],
        details: { [parent]: { solutions: [{ id: 'S1', name: '在售方案', status: '在售' }], competitors: [rival] } },
      })}'),
      ('compatibility','market-cells-2','市场','${JSON.stringify({
        rows: [{ cell_key: child, parent_cell_key: parent, our_revenue_2025_yi: 0.4 }],
        details: { [child]: { solutions: [{ id: 'S2', name: '规划方案', status: '规划' }] } },
      })}');
  `);
  await importCompatibility(db.query, {
    lines: [], plans: [], market: [],
    architecture: {
      line1: [
        { kind: 'family', id: 'F', name: '产品族', status: '', note: '', parent: null, platforms: ['PL'] },
        { kind: 'platform', id: 'PL', name: '平台', status: '', note: '平台备注', parent: null, platforms: [], links: ['cbb:CBB'] },
        { kind: 'cbb', id: 'CBB', name: '基线 CBB', status: '', note: '', parent: null, platforms: [] },
      ], line2: [], line3: [], line4: [], line5: [],
    },
    catalog: { statuses: [], lines: Object.fromEntries(['L1', 'L2', 'L3', 'L4', 'L5'].map((code) => [code, {
      families: [{ code: 'F', name: '产品族' }],
      series: [{ id: 'S', name: '系列', family: 'F' }],
      products: code === 'L1' ? [{ id: 'M', code: 'M-1', name: '测试型号', family: 'F', series: 'S', sap: 'SAP-1',
        specs: [{ key: 'bw', label: '带宽', values: ['12 kHz'] }], counterparts: [{ id: 'CP', company: '在位公司', model: 'CP-1' }] }] : [],
    }])) },
  }, true);
  await pg.exec(`UPDATE planning.plan_architecture_versions
    SET ops = '[{"op":"rename","kind":"cbb","id":"CBB","name":"负责人 CBB"}]' WHERE view = 'line1'`);
  actions = createWorkbenchActions(db, unavailableReferences, async (id) => String(id) === '9' ? [] : ['planning_reader'],
    undefined, (id) => people.get(id));
});

afterAll(async () => { await fixture?.close(); });

async function request<K extends keyof WorkbenchApi & keyof typeof actions>(name: K, input = {}, options: {
  user?: number; method?: 'GET' | 'POST'; apiKey?: boolean;
} = {}): Promise<WorkbenchApi[K]['output']> {
  const headers = new Map<string, string>();
  const ctx = {
    state: { currentUser: { id: options.user ?? 1 }, currentRole: 'planning_reader', apiKey: options.apiKey, authTokenRole: options.apiKey ? 'planning_reader' : undefined },
    request: { method: options.method ?? 'GET' }, query: input, action: { params: { values: input } },
    body: undefined as unknown,
    set: (key: string, value: string) => { headers.set(key, value); },
    throw: (status: number, message: string): never => { throw Object.assign(new Error(message), { status }); },
  };
  await actions[name](ctx, async () => {});
  expect(headers.get('Cache-Control')).toBe('private, no-store');
  return (ctx.body as { data: WorkbenchApi[K]['output'] }).data;
}

it('renders prefill tiers and the sourced 4+4 values while retaining confirmed-only MCP output', async () => {
  const company: Targets = await request('targets', { line: 'CO' });
  expect(company.tiers).toHaveLength(6);
  expect(company.tiers.every((tier) => tier.prefill)).toBe(true);
  expect(company.scorecard?.rows[0].cells.slice(2, 6)).toEqual([
    '收入 95 / 毛利 32', '收入 110 / 毛利 40', '收入 130 / 毛利 48', '收入 160 / 毛利 62',
  ]);
  expect(company.scorecard?.rows[1].cells.slice(2, 6)).toEqual(['12%', '13%', '15%', '16%']);
  expect(company.scorecard?.rows[0].marks[3]?.pending).toBe(true);
  expect((await request('targets', { line: 'P1' })).tiers).toContainEqual(expect.objectContaining({ amount: 50, prefill: true }));
  const strict = await currentTargetTiers(fixture.db.query, ['CO', 'P1', 'IN']);
  expect(strict.get('CO')?.达标).toEqual([null, null, null]);
  expect(strict.get('P1')?.挑战).toEqual([null, null, null]);
  expect(strict.get('IN')?.达标).toEqual([35, 40, 50]);
  expect(JSON.stringify(company)).not.toContain('private-fixture');
});

it('lists owned chapters, provider work, three-line deltas and readable support material', async () => {
  const my = await request('annualMy');
  expect(my.units).toEqual([expect.objectContaining({ unit: expect.objectContaining({ id: 'P1' }),
    chapters: [expect.objectContaining({ number: '3.1', status: '已预填' })] })]);
  expect(my.collaborations).toContainEqual(expect.objectContaining({
    unit: expect.objectContaining({ id: 'CO' }), number: '2.1', providers: ['经营协同'],
  }));
  expect((await request('annualMy', {}, { user: 2 })).units.map(({ unit }) => unit.id)).toEqual(['IN']);
  const comparison = await request('targetComparison');
  expect(comparison.lines.map(({ id }) => id)).toEqual(['P1', 'IN', 'PX']);
  expect(comparison.rows[0]).toMatchObject({ year: 2027, tier: '达标', total: { amount: 108, prefill: true }, difference: { amount: -2 } });
  expect(comparison.rows[1]).toMatchObject({ tier: '挑战', total: null, difference: null });
  expect((await request('annualMaterials')).map(({ id }) => id)).toEqual(['P1', 'annual-guide']);
  await expect(request('annualMaterial', { kind: 'document', id: 'annual-guide' })).resolves.toMatchObject({ markdown: '## 阅读说明' });
  await expect(request('annualMaterial', { kind: 'foundation', id: 'P1' })).resolves.toMatchObject({ foundation: { waist: [{ layer: '产品平台' }] } });
});

it('reads one market detail on demand and labels parent-scope competitors separately', async () => {
  const grid = await request('marketCells', { level: 1 });
  expect(grid).not.toHaveProperty('details');
  await expect(request('marketDetail', { level: 1, cell: 'A1|CI-auto' })).resolves.toMatchObject({
    global_market_size_yi: 9, serviceable_market_size_yi: 7, our_revenue_2025_yi: 1,
    solutions: [{ name: '在售方案' }], competitors: [{ name: '在位公司', allocated_revenue_yi: 2 }],
  });
  const child = await request('marketDetail', { level: 2, cell: 'A1.1|CI-auto' });
  expect(child).toMatchObject({ our_revenue_2025_yi: 0.4, solutions: [{ name: '规划方案' }], parentCompetitors: [{ name: '在位公司' }] });
  expect(child.competitors).toBeUndefined();
  await expect(request('marketDetail', { level: 2, cell: 'missing' })).rejects.toMatchObject({ status: 404 });
});

it('preserves versioned detail and source-backed product specs and counterparts', async () => {
  const result = await request('architecture', { view: 'line1' });
  expect(result?.owner.nodes).toContainEqual(expect.objectContaining({ id: 'CBB', name: '负责人 CBB', was: { name: '基线 CBB' } }));
  expect(result?.baseline).toContainEqual(expect.objectContaining({ id: 'PL', links: ['cbb:CBB'], note: '平台备注' }));
  const catalog = await request('catalog', { productLine: 'L1' });
  expect(catalog?.products[0]).toMatchObject({ family: 'F', series: 'S', sap: 'SAP-1',
    specs: [{ label: '带宽', values: ['12 kHz'] }], counterparts: [{ company: '在位公司', model: 'CP-1' }] });
});

it('charts the company financial table’s selected revenue and reconciles 4+4 without changing MCP tiers', async () => {
  await fixture.db.transaction(async (query) => {
    const [original] = await query<{ mcp_plan: unknown }>("SELECT mcp_plan FROM planning.planning_lines WHERE line_id = 'CO'");
    await query(`UPDATE planning.planning_lines SET mcp_plan = '{
      "scope":"company","record_id":"PLAN-2027-CO","targets_3y":[
        {"year":2027,"revenue":100,"gross_profit":36,"unit":"万元","caliber":"含税","approval_status":"拟议"},
        {"year":2028,"revenue":0.014,"gross_profit":0.0048,"unit":"亿元","caliber":"含税","approval_status":"批准"},
        {"year":2029,"gross_profit":62,"unit":"万元","caliber":"含税","approval_status":"拟议"}
      ]}' WHERE line_id = 'CO'`);
    try {
      const result = await targets(query, { name: '测试', roles: ['planning_reader'] }, 'CO');
      expect(result.tiers.filter(({ tier }) => tier === '达标')).toEqual([
        { tier: '达标', year: 2027, amount: 100, unit: '万元', source: '公司规划正本（拟议）', proposed: true },
        { tier: '达标', year: 2028, amount: 140, unit: '万元', source: '公司规划正本（已批准）' },
        { tier: '达标', year: 2029, amount: 160, unit: '万元', source: '三年目标表（预填待确认）', prefill: true },
      ]);
      expect(result.financial?.rows[0].cells.slice(2, 5)).toEqual(['100 万元', '0.014 亿元', '160']);
      const score = result.scorecard?.rows[0];
      expect(score?.cells[3]).toMatch(/^收入 100 万元/);
      expect(score?.cells[4]).toMatch(/^收入 0\.014 亿元/);
      expect(score?.cells[5]).toBe('收入 160 / 毛利 62 万元');
      expect(score?.marks[5]?.pending).toBe(true);
      await expect(invokeTool(query, { credentialId: 'fixture', unionId: 'on_fixture_one' }, 'planning_get_plan', { line_id: 'CO' }))
        .resolves.toMatchObject({ target_tiers: [] });
    } finally {
      await query("UPDATE planning.planning_lines SET mcp_plan = $1::text::jsonb WHERE line_id = 'CO'",
        [original.mcp_plan === null ? null : JSON.stringify(original.mcp_plan)]);
    }
  });
});

it('uses the confirmed company table over a conflicting proposed record across the chapter and three-year page', async () => {
  const { db, pg, close } = await postgresFixture();
  try {
    const [section] = await fixture.db.query<{ tables: unknown }>(
      "SELECT tables FROM planning.plan_sections WHERE scope = 'company' AND section_number = '2.1'",
    );
    await db.query(`INSERT INTO planning.plan_sections (scope, section_number, title, kind, stage, group_name,
      position, tables, guidance_markdown, status, source_type, source_path, source_hash)
      VALUES ('company','2.1','三年目标','table','draft','目标',1,$1::text::jsonb,'','待填','fixture','fixture','fixture')`,
    [JSON.stringify(section.tables)]);
    await pg.exec(`
      INSERT INTO planning.planning_lines (line_id, record_id, name, status, position, mcp_plan)
      VALUES ('CO','PLAN-2027-CO','公司','company',0,'{
        "scope":"company","record_id":"PLAN-2027-CO","targets_3y":[
          {"year":2027,"revenue":100,"gross_profit":36,"unit":"万元","caliber":"含税","approval_status":"拟议"},
          {"year":2028,"revenue":120,"unit":"万元","caliber":"含税","approval_status":"批准"}
        ]}');
      INSERT INTO planning.plan_table_contents (line_id, scope, section_number, table_index, revision, rows)
      VALUES ('CO','company','2.1',0,1,'[{"key":"t0","cells":{
        "2":{"v":"110 万元","src":"assistant"}, "3":{"v":"130 万元","src":"assistant"}
      }}]');
    `);
    const actor = { id: '1', name: '公司负责人', roles: ['planning_admin'] };
    const identity = { credentialId: 'fixture', unionId: 'on_fixture_one' };
    const readMcpPlan = () => invokeTool(db.query, identity, 'planning_get_plan', { line_id: 'CO' });
    const before = await targets(db.query, actor, 'CO');
    expect(before.tiers[0]).toMatchObject({ tier: '达标', year: 2027, amount: 100, proposed: true });
    expect(before.financial?.rows[0].cells[2]).toBe('100 万元');
    expect(before.scorecard?.rows[0].cells[3]).toMatch(/^收入 100 万元/);
    await expect(readMcpPlan()).resolves.toMatchObject({ target_tiers: [] });

    const chapter = await confirmChapter(db, actor, 'CO', '2.1', [1, 0]);
    const reloaded = await readAnnualChapter(db.query, actor, 'CO', '2.1');
    for (const result of [chapter, reloaded]) {
      expect(result.status).toBe('已确认');
      expect(result.tables[0].rows[0].cells.slice(2, 4)).toEqual(['110 万元', '120 万元']);
      expect(result.tables[1].rows[0].cells[3]).toMatch(/^收入 110 万元/);
      expect(result.tables[1].rows[0].cells[4]).toMatch(/^收入 120 万元/);
      expect(result.tables[1].rows[0].cells[4]).not.toContain('同比 20.0%');
    }
    const after = await targets(db.query, actor, 'CO');
    const confirmed = { tier: '达标', year: 2027, amount: 110, unit: '万元', source: '三年目标表' };
    expect(after.tiers).toEqual([
      confirmed, { tier: '达标', year: 2028, amount: 120, unit: '万元', source: '公司规划正本（已批准）' },
    ]);
    expect(after.financial?.rows[0].cells[2]).toBe('110 万元');
    expect(after.financial?.rows[0].marks[2]).toMatchObject({ source: 'assistant', pending: false });
    expect(after.scorecard?.rows[0].cells[3]).toBe('收入 110 万元 / 毛利 36 万元');
    expect(after.scorecard?.rows[0].cells[4]).not.toContain('同比 20.0%');
    const comparison = await targetComparison(db.query);
    expect(comparison.rows[0]).toMatchObject({ year: 2027, tier: '达标', company: { amount: 110, prefill: false } });
    await expect(readMcpPlan()).resolves.toMatchObject({ target_tiers: [
      confirmed, { ...confirmed, year: 2028, amount: 130 },
    ] });
  } finally {
    await close();
  }
});

it('includes waiting sections in both lists for a unit owner who is also an assigned provider', async () => {
  await fixture.db.transaction(async (query) => {
    await query(`INSERT INTO planning.plan_sections
      (scope,section_number,title,kind,stage,group_name,position,tables,guidance_markdown,providers,status,source_type,source_path,source_hash)
      SELECT scope, chapter.number, chapter.title, kind, stage, group_name, position + chapter.seq,
        tables, guidance_markdown, '["经营协同"]', chapter.status, source_type, source_path, source_hash
      FROM planning.plan_sections CROSS JOIN (VALUES ('3.2','未填章节','待填',1),
        ('3.3','等待资料','待财务提供',2), ('3.4','已确认章节','已确认',3)) AS chapter(number,title,status,seq)
      WHERE scope = 'product_line' AND section_number = '3.1'`);
    try {
      const my = await annualMy(query, { name: '测试', unionId: 'on_fixture_one', roles: ['planning_reader'] });
      expect(my.units.find(({ unit }) => unit.id === 'P1')?.chapters.map(({ number, status }) => ({ number, status }))).toEqual([
        { number: '3.1', status: '已预填' }, { number: '3.2', status: '待填' }, { number: '3.3', status: '待财务提供' },
      ]);
      expect(my.collaborations.filter(({ unit }) => unit.id === 'P1').map(({ number, providers }) => ({ number, providers }))).toEqual([
        { number: '3.1', providers: ['经营协同'] }, { number: '3.2', providers: ['经营协同'] }, { number: '3.3', providers: ['经营协同'] },
      ]);
    } finally {
      await query("DELETE FROM planning.plan_sections WHERE scope = 'product_line' AND section_number IN ('3.2','3.3','3.4')");
    }
  });
});

it('links the same direct and one-intermediate SAP CBBs in the model drawer and the shelf', async () => {
  const { db, pg } = fixture;
  await pg.exec(`
    CREATE SCHEMA bom_fixture;
    CREATE TABLE bom_fixture.ont_product_models (entity_id uuid, planning_node_key text, model_code text, sap_code text);
    INSERT INTO bom_fixture.ont_product_models VALUES ('20000000-0000-0000-0000-000000000001','M','M-1','FIN');
    CREATE TABLE bom_fixture.rd_plm_parts (sap_code text, name text, product_type text, data_source text);
    INSERT INTO bom_fixture.rd_plm_parts VALUES ('FIN','成品','FINISHED','sap_live'), ('OTHER','另一个成品','FINISHED','sap_live'),
      ('DIR','直连部件','STRUCTURE','sap_live'), ('IND','穿透部件','STRUCTURE','sap_live'), ('UNRELATED','其他部件','STRUCTURE','sap_live');
    CREATE TABLE bom_fixture.rd_plm_bom_rows
      (parent_material text, child_material text, sap_code text, bom_key text, product_id text, data_source text);
    INSERT INTO bom_fixture.rd_plm_bom_rows VALUES
      ('FIN','DIR',NULL,'FIN-BOM',NULL,'sap_live'), ('FIN','MID1',NULL,'FIN-BOM',NULL,'sap_live'),
      ('','MID2',NULL,'FIN-BOM','FIN','sap_live'), ('MID1','IND',NULL,'MID1-BOM',NULL,'sap_live'),
      ('MID2','','IND','MID2-BOM',NULL,'sap_live'), ('OTHER','UNRELATED',NULL,'OTHER-BOM',NULL,'sap_live'),
      ('FIN','UNRELATED',NULL,'STALE-BOM',NULL,'preview');
  `);
  const references = directPlanningReferences(db.query, { ontologySchema: 'bom_fixture', rdSchema: 'bom_fixture' });
  const shelf = await cbb(db.query, references);
  expect(shelf.items.map(({ sap, finished, boms }) => ({ sap, finished, boms }))).toEqual([
    { sap: 'IND', finished: 1, boms: 2 },
    { sap: 'DIR', finished: 1, boms: 1 },
    { sap: 'UNRELATED', finished: 1, boms: 1 },
  ]);
  const details = await productReference(references, { key: 'M', code: 'M-1' });
  expect(details.cbb).toEqual([{ sap: 'IND', name: '穿透部件' }, { sap: 'DIR', name: '直连部件' }]);
});

it('rejects legacy issuance after authorization and validation without writing credentials or logs', async () => {
  const counts = () => fixture.db.query(`SELECT
    (SELECT count(*)::int FROM planning.plan_credentials) AS credentials,
    (SELECT count(*)::int FROM planning.plan_call_logs) AS logs`);
  const before = await counts();
  const issue = (user: number, label = '编辑器') => request('issueMcpCredential', { label }, { method: 'POST', user });
  await expect(issue(1)).rejects.toMatchObject({
    status: 410, message: '规划工作台旧版 MCP 凭证签发已停用，请前往「个人设置 → MCP 接入」通过共享外壳统一签发。',
  });
  await expect(issue(9)).rejects.toMatchObject({ status: 403, message: '无规划工作台访问权限' });
  await expect(issue(3)).rejects.toMatchObject({ status: 403 });
  await expect(issue(1, ' ')).rejects.toMatchObject({ status: 400 });
  expect(await counts()).toEqual(before);
});

it('lists only public history for the owner and audits owner-only revocation', async () => {
  const { db } = fixture;
  const token = 'pmcp_' + 'a'.repeat(43);
  await db.query(`INSERT INTO planning.plan_credentials (id, union_id, label, token_hash, created_at, revoked_at) VALUES
    ('legacy', 'on_fixture_one', '编辑器', $1, '2026-01-03 UTC', NULL),
    ('unused', 'on_fixture_one', '文档助手', repeat('2', 64), '2026-01-02 UTC', NULL),
    ('revoked', 'on_fixture_one', '自动同步', repeat('3', 64), '2026-01-01 UTC', '2026-01-02 UTC')`, [tokenDigest(token)]);
  await db.query(`INSERT INTO planning.plan_call_logs (credential_id, union_id, tool, status, created_at) VALUES
    ('legacy', 'on_fixture_one', 'tools:list', 'success', '2026-01-04 UTC'),
    ('legacy', 'on_fixture_one', 'tools:list', 'success', '2026-01-05 UTC'),
    ('legacy', 'on_fixture_one', 'tools:list', 'error', '2026-01-06 UTC'),
    ('revoked', 'on_fixture_one', 'credentials:revoke', 'success', '2026-01-02 UTC')`);
  const list = await request('mcpCredentials');
  expect(list.map(({ id }) => id)).toEqual(['legacy', 'unused', 'revoked']);
  const publicFields: (keyof McpCredential)[] = ['created_at', 'id', 'label', 'last_used_at', 'revoked_at'];
  for (const item of list) expect(Object.keys(item).sort()).toEqual(publicFields);
  expect(JSON.stringify(list)).not.toContain(token);
  expect(JSON.stringify(list)).not.toContain(tokenDigest(token));
  expect(list[0]).toMatchObject({ label: '编辑器', revoked_at: null });
  expect(new Date(list[0].last_used_at!)).toEqual(new Date('2026-01-05T00:00:00Z'));
  expect(list[1]).toMatchObject({ last_used_at: null, revoked_at: null });
  expect(list[2].last_used_at).toBeNull();
  expect(new Date(list[2].revoked_at!)).toEqual(new Date('2026-01-02T00:00:00Z'));
  await expect(request('mcpCredentials', {}, { user: 2 })).resolves.toEqual([]);
  await expect(request('mcpCredentials', {}, { user: 9 })).rejects.toMatchObject({ status: 403 });
  await expect(request('mcpCredentials', {}, { user: 3 })).rejects.toMatchObject({ status: 403 });
  await expect(request('mcpCredentials', {}, { apiKey: true })).rejects.toMatchObject({ status: 403 });
  const revoke = (user: number) => request('revokeMcpCredential', { id: 'legacy' }, { method: 'POST', user });
  await expect(revoke(2)).rejects.toMatchObject({ status: 404 });
  await expect(authenticate(db, 'Bearer ' + token)).resolves.toEqual({ credentialId: 'legacy', unionId: 'on_fixture_one' });
  await expect(revoke(1)).resolves.toEqual({ id: 'legacy' });
  await expect(authenticate(db, 'Bearer ' + token)).rejects.toMatchObject({ status: 401 });
  const [revoked] = await request('mcpCredentials');
  expect(revoked.revoked_at).toBeTruthy();
  expect(revoked.last_used_at).toEqual(list[0].last_used_at);
  expect(await db.query(`SELECT tool, union_id, status FROM planning.plan_call_logs
    WHERE credential_id = 'legacy' AND tool LIKE 'credentials:%'`))
    .toEqual([{ tool: 'credentials:revoke', union_id: 'on_fixture_one', status: 'success' }]);
});
