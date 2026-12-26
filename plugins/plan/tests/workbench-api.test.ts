import { createHash } from 'node:crypto';
import readXlsx, { readSheetNames } from 'read-excel-file/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { unavailableReferences, directPlanningReferences } from '../src/server/ontology';
import { prepareWorkbenchRoles, type RoleState } from '../src/server/workbench/roles';
import { createWorkbenchActions, resource, resources, type WorkbenchAction } from '../src/server/workbench/routes';
import type { AnnualExportFile, AnnualHistory, AnnualWorkspace, Chapter, Growth, Targets } from '../src/shared/panels';
import { postgresFixture } from './postgres-fixture';

let fixture: Awaited<ReturnType<typeof postgresFixture>>;
let actions: ReturnType<typeof createWorkbenchActions>;

const activeUser = (id: number) => ({
  id, nickname: '合成用户', username: 'oidc_' + createHash('sha256').update('user-fixture').digest('hex').slice(0, 16),
});
const userRoles: Record<string, string[]> = {
  1: ['planning_reader'], 2: ['planning_editor'], 3: ['root', 'planning_admin', 'planning_reader'],
  4: ['member', 'root'], 5: ['member'],
};
const roles = (id: string | number) => Promise.resolve(userRoles[id] ?? []);
const template = (columns: string[], templateRows: string[][]) => ({ columns, templateRows });

beforeAll(async () => {
  fixture = await postgresFixture();
  const { db, pg } = fixture;
  await pg.exec(`
    INSERT INTO planning.planning_lines(line_id,record_id,product_line_id,name,status,position,mcp_plan)
    VALUES ('P1','PLAN-2027-P1','L1','甲线','active',1,'{"planning_years":{"base":2026,"y1":2027,"y2":2028,"y3":2029}}');
    INSERT INTO planning.plan_line_owners(product_line_id,union_id) VALUES ('L1','user-fixture');
    INSERT INTO planning.plan_architecture_versions(line_id,view,revision,ops,baseline)
    VALUES ('P1','line1',1,'[{"op":"rename","kind":"cbb","id":"CBB-1","name":"新 CBB"}]',
      '[{"kind":"cbb","id":"CBB-1","name":"旧 CBB","status":"规划","parent":null,"platforms":[]}]');
    INSERT INTO planning.plan_catalog_versions(line_id,product_line,revision,ops,baseline)
    VALUES ('P1','L1',1,'[{"op":"rename","id":"P1","name":"示例型号"}]',
      '{"families":[{"code":"F1","name":"传声器"}],"series":[],"products":[{"id":"P1","name":"旧型号","code":"P1-1","family":"F1","series":null,"status":"现售","note":"","origin":"规划"}]}');
    INSERT INTO planning.base_unit_map (business_unit,kind,line_id,position) VALUES ('甲线','line','P1',1);
    INSERT INTO planning.base_sync_runs(id,table_id,started_at,status) VALUES (1,'sample-profit',now(),'ok');
    INSERT INTO planning.base_sync_records(table_id,record_id,fields,run_id) VALUES
      ('sample-profit','company','{"维度":"公司","年度":"2026","月份":"11","实际费用":1}',1),
      ('sample-profit','line','{"维度":"产品线","产品线":[{"text":"甲线"}],"年度":"2026","月份":"11","累计出货额":72,"累计毛利额":20}',1);
    INSERT INTO planning.plan_working_versions(kind,legacy_id,product_line_id,status,body)
    VALUES ('draft',1,'L1','submitted','{}');
  `);
  for (const [number, title, tables] of [
    ['3.1', '三年目标', [
      template(['指标', '基准年', '2027', '增长', '2028', '增长', '2029'], [['收入·达标','', '', '', '', '', ''], ['收入·挑战','', '', '', '', '', '']]),
      template(['类别', '指标', '2027'], [['财务', '收入与毛利', '']]),
    ]],
    ['3.15', '节点预测', [
      template(['指标'], [['分类']]),
      template(['年', '来源', '存量', '机会额', '加权', '预测收入合计'], [['2027', '', '', '', '', ''], ['**合计**', '', '', '', '', '']]),
    ]],
    ['5.1', '年度经营指标', [template(['指标', '金额'], [['达标', '']])]],
    ['5.7', '年度预算', [template(['序号', '科目', '2026', '2027'], [['1', '测试科目', '', ''], ['2', '毛利', '', '']])]],
    ['7', '评审', []],
  ] as const) {
    const metadata = tables.map((table, index) => ({ ...table, key: number + '-table-' + (index + 1) }));
    await db.query(`INSERT INTO planning.plan_sections
      (scope,section_number,title,kind,stage,group_name,position,tables,guidance_markdown,status,source_type,source_path,source_hash)
      VALUES ('product_line',$1,$2,'table','draft','目标',1,$3::text::jsonb,'测试指引','待填','测试','fixture','fixture')`, [number, title, JSON.stringify(metadata)]);
  }
  await db.query(`INSERT INTO planning.plan_table_contents (line_id,scope,section_number,table_index,revision,rows) VALUES
    ('P1','product_line','3.1',0,2,'[{"key":"t0","cells":{"2":{"v":"100","src":"owner"},"4":{"v":"120","src":"owner"}}},{"key":"t1","cells":{"2":{"v":"130","src":"assistant","by":"private-identity"}}}]'),
    ('P1','product_line','3.15',1,1,'[{"key":"t0","cells":{"5":{"v":"85","src":"owner"}}}]')`);
  actions = createWorkbenchActions(db, unavailableReferences, roles);
});
afterAll(async () => { await fixture?.close(); });

class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

const prepare = prepareWorkbenchRoles(resources, roles, (type) => 'nb_' + type + '_main');
const loginToken = 'login-token';
const loginClaims = { temp: true, jti: 'login-jti', signInTime: 1_500_000, userId: 3 };

interface LoginFixture {
  resourceName?: string;
  role?: string | null;
  cookie?: string | null;
  claims?: Partial<typeof loginClaims> | null;
  authenticator?: string | null;
}

function loginRequest(state: RoleState, {
  resourceName = resource, role = 'member', cookie = loginToken, claims = loginClaims, authenticator = 'basic',
}: LoginFixture = {}) {
  const headers: Record<string, string> = {};
  if (role) headers['x-role'] = role;
  return {
    app: {
      authManager: { jwt: { decode: async (token: string) => {
        expect(token).toBe(loginToken);
        if (!claims) throw new Error('Invalid signature');
        return claims;
      } } },
      db: { getRepository: (name: string) => {
        expect(name).toBe('issuedTokens');
        return { findOne: async (options: object) => {
          expect(options).toMatchObject({ filter: { jti: loginClaims.jti, userId: loginClaims.userId, signInTime: loginClaims.signInTime } });
          return { authenticator };
        } };
      } },
    },
    state, headers, action: { resourceName },
    get: (name: string) => headers[name.toLowerCase()] || '',
    getBearerToken: () => loginToken,
    cookies: { get: (name: string) => name === 'nb_authToken_main' ? cookie ?? undefined : undefined },
    res: { getHeader: () => undefined },
    throw: (status: number, message: string): never => { throw new HttpError(status, message); },
  };
}

async function invoke(name: keyof typeof actions, input: object = {}, options: {
  id?: number; role?: string | null; currentRoles?: string[]; authTokenRole?: string; apiKey?: boolean;
  method?: string; handler?: WorkbenchAction; login?: LoginFixture;
} = {}) {
  const id = options.id ?? 1;
  const currentRole = options.role === null ? undefined : options.role ?? (id === 2 ? 'planning_editor' : 'planning_reader');
  const headers: Record<string, string> = {};
  const ctx = {
    state: { currentUser: id ? activeUser(id) : undefined, currentRole, currentRoles: options.currentRoles,
      authTokenSource: 'authorization', authTokenRole: options.authTokenRole, apiKey: options.apiKey },
    request: { method: options.method ?? 'GET' },
    query: input, action: { params: { values: input } }, body: undefined as unknown,
    set: (key: string, value: string) => { headers[key] = value; },
    throw: (status: number, message: string): never => { throw new HttpError(status, message); },
  };
  const run = () => (options.handler ?? actions[name])(ctx, async () => {});
  if (options.login) await prepare(loginRequest(ctx.state, { ...options.login, role: currentRole ?? null }), run);
  else await run();
  expect(headers['Cache-Control']).toBe('private, no-store');
  return (ctx.body as { data: unknown }).data;
}

describe('planning workbench NocoBase actions', () => {
  it('requires authentication and validates methods and parameters', async () => {
    await expect(invoke('units', {}, { id: 0 })).rejects.toMatchObject({ status: 401 });
    for (const action of ['catalog', 'techTree'] as const) {
      await expect(invoke(action, {}, { method: 'POST' })).rejects.toMatchObject({ status: 409, message: 'MOVED_TO_PRODUCT_WORKBENCH_SSOT' });
    }
    await expect(invoke('units', {}, { method: 'POST' })).rejects.toMatchObject({ status: 405 });
    await expect(invoke('architecture', { view: 'fake-view' })).rejects.toMatchObject({ status: 400 });
    await expect(invoke('units')).resolves.toEqual([{ id: 'P1', name: '甲线', scope: 'product_line', aliases: ['PLAN-2027-P1'] }]);
  });

  it('keeps the granted intersection for explicit single and union selections', async () => {
    await expect(invoke('budget', { line: 'P1' }, { id: 3, role: 'planning_reader' })).resolves.toMatchObject({ canSaveVersion: false });
    await expect(invoke('budget', { line: 'P1' }, {
      id: 3, role: '__union__', currentRoles: ['planning_reader', 'member'],
    })).resolves.toMatchObject({ canSaveVersion: false });
    await expect(invoke('units', {}, { id: 4, role: 'member' })).rejects.toMatchObject({ status: 403 });
  });

  it('uses granted roles for interactive sessions with an obsolete or missing role', async () => {
    await expect(invoke('budget', { line: 'P1' }, { id: 3, role: 'member', login: {} })).resolves.toMatchObject({ canSaveVersion: true });
    await expect(invoke('units', {}, { id: 3, role: null, login: {} })).resolves.toEqual([
      { id: 'P1', name: '甲线', scope: 'product_line', aliases: ['PLAN-2027-P1'] },
    ]);
    await expect(invoke('units', {}, { id: 3, role: 'anonymous', login: {} })).rejects.toMatchObject({ status: 403 });
  });

  it('does not recover stale roles from a Bearer credential without a verified browser login', async () => {
    const selection = { id: 3, role: 'member' };
    await expect(invoke('budget', { line: 'P1' }, selection)).rejects.toMatchObject({ status: 403 });
    await expect(invoke('budget', { line: 'P1' }, { ...selection, login: { cookie: null } })).rejects.toMatchObject({ status: 403 });
    await expect(invoke('budget', { line: 'P1' }, { ...selection, login: { cookie: 'other-token' } })).rejects.toMatchObject({ status: 403 });
    await expect(invoke('budget', { line: 'P1' }, { ...selection, login: { claims: null } })).rejects.toMatchObject({ status: 403 });
    await expect(invoke('budget', { line: 'P1' }, { ...selection, login: { claims: { userId: 3, temp: false } } }))
      .rejects.toMatchObject({ status: 403 });
    await expect(invoke('budget', { line: 'P1' }, { ...selection, login: { authenticator: null } })).rejects.toMatchObject({ status: 403 });
  });

  it('rejects users with no actual planning roles', async () => {
    await expect(invoke('units', {}, { id: 5, role: 'planning_admin' })).rejects.toMatchObject({ status: 403 });
    await expect(invoke('units', {}, { id: 6, role: 'planning_admin' })).rejects.toMatchObject({ status: 403 });
  });

  it('keeps API keys within their signed roles', async () => {
    await expect(invoke('budget', { line: 'P1' }, { id: 3, role: 'root', authTokenRole: 'planning_reader' }))
      .resolves.toMatchObject({ canSaveVersion: false });
    await expect(invoke('units', {}, { id: 3, role: 'root', authTokenRole: 'member', login: {} })).rejects.toMatchObject({ status: 403 });
    await expect(invoke('units', {}, { id: 3, role: 'member', apiKey: true })).rejects.toMatchObject({ status: 403 });
  });

  it.each(['planWorkbench', 'planningWorkbench'])('checks roles before ACL on %s', async (resourceName) => {
    const state: RoleState = { currentUser: activeUser(3), authTokenSource: 'authorization' };
    const ctx = loginRequest(state, { resourceName });
    const { headers } = ctx;
    await prepare(ctx, async () => expect(headers['x-role']).toBeUndefined());
    headers['x-role'] = 'planning_reader';
    await prepare(ctx, async () => expect(headers['x-role']).toBe('planning_reader'));
    headers['x-role'] = 'member';
    await prepare({ ...ctx, action: { resourceName: 'users' } }, async () => expect(headers['x-role']).toBe('member'));
    await expect(prepare({ ...ctx, state: { ...state, authTokenRole: 'member' } }, async () => {
      throw new Error('The stale API key must be rejected before ACL');
    })).rejects.toMatchObject({ status: 403 });
    expect(headers['x-role']).toBe('member');
  });

  it('combines planning lines, approved scenario cells and synced operating figures', async () => {
    const target = await invoke('targets', { line: 'L1' });
    expect(target).toMatchObject({
      actual: { year: 2026, month: 11, revenue: 72, gross: 20 },
      tiers: [{ tier: '达标', year: 2027, amount: 100 }, { tier: '达标', year: 2028, amount: 120 },
        { tier: '挑战', year: 2027, amount: 130, prefill: true }],
      financial: { revision: 2 }, scorecard: { columns: ['类别', '指标', '2027'] },
    });
    expect(JSON.stringify(target)).not.toContain('private-identity');
  });

  it('resolves both architecture versions, catalog overlays and CBB degradation', async () => {
    await expect(invoke('architecture', { view: 'line1' })).resolves.toMatchObject({
      baseline: [{ name: '旧 CBB' }], owner: { nodes: [{ name: '新 CBB', change: 'changed' }] },
    });
    await expect(invoke('companyArchitecture')).resolves.toMatchObject([
      { view: 'line1', architecture: { baseline: [{ name: '旧 CBB' }] } },
    ]);
    await expect(invoke('catalog', { productLine: 'L1' })).resolves.toMatchObject({
      products: [{ name: '示例型号' }], baseline: { products: [{ name: '旧型号' }] },
    });
    await expect(invoke('productReference', { key: 'P1', code: 'P1-1' })).resolves.toMatchObject({ ontologyAvailable: false, rdAvailable: false });
    await expect(invoke('cbb')).resolves.toMatchObject({ available: false, items: [{ id: 'CBB-1', sap: null }] });
  });

  it('serves both migrated market levels as read-only authenticated actions and loads the historical tech tree', async () => {
    const { pg } = fixture;
    await pg.exec(`INSERT INTO planning.plan_assets(kind, legacy_key, title, projection) VALUES
      ('compatibility', 'market-cells-1', '市场总览', '{"rows":[{"cell_key":"A1|CI-auto","global_market_size_yi":2,"coverage_gap":true}]}'),
      ('compatibility', 'market-cells-2', '市场总览', '{"rows":[{"cell_key":"A1.1|CI-auto","global_market_size_yi":0.3}]}')`);
    await expect(invoke('marketCells', { level: '1' })).resolves.toEqual({ rows: [{ cell_key: 'A1|CI-auto', global_market_size_yi: 2, coverage_gap: true }] });
    await expect(invoke('marketCells', { level: '2' })).resolves.toEqual({ rows: [{ cell_key: 'A1.1|CI-auto', global_market_size_yi: 0.3 }] });
    await expect(invoke('marketCells', { level: '3' })).rejects.toMatchObject({ status: 400 });
    await expect(invoke('marketCells', { level: '1' }, { method: 'POST' })).rejects.toMatchObject({ status: 405 });
    await expect(invoke('marketCells', { level: '1' }, { id: 0 })).rejects.toMatchObject({ status: 401 });
    await expect(invoke('techTree')).resolves.toMatchObject({
      domains: [], platforms: [],
    });
  });

  it('reads a ranked limit of 30 SAP CBBs and direct ontology/R&D links when installed', async () => {
    const { pg, db } = fixture;
    await pg.exec(`
      CREATE SCHEMA foundation;
      CREATE TABLE foundation.rd_plm_parts (sap_code text, name text, product_type text, reuse_grade text, data_source text);
      CREATE TABLE foundation.rd_plm_bom_rows (parent_material text, child_material text, sap_code text, bom_key text, data_source text);
      INSERT INTO foundation.rd_plm_parts SELECT 'C' || i, '部件 ' || i, 'STRUCTURE', 'A级', 'sap_live' FROM generate_series(1,34) i;
      INSERT INTO foundation.rd_plm_parts VALUES ('F', '成品', 'FINISHED', NULL, 'sap_live');
      INSERT INTO foundation.rd_plm_bom_rows SELECT 'F','C' || i, 'C' || i, 'FBOM', 'sap_live' FROM generate_series(1,34) i;
      CREATE TABLE foundation.ont_product_models (entity_id uuid, planning_node_key text, model_code text, sap_code text, status text);
      INSERT INTO foundation.ont_product_models VALUES ('20000000-0000-0000-0000-000000000001','P1','P1-1','F','active');
      CREATE TABLE foundation.rd_products (id bigint, planning_product_id text, display_name text, product_code text, primary_sap_code text);
      INSERT INTO foundation.rd_products VALUES (1,'P1','研发型号','P1-1','F');
      CREATE TABLE foundation.rd_product_versions (product_id bigint, version_code text);
      INSERT INTO foundation.rd_product_versions VALUES (1,'V1');
    `);
    const bridge = directPlanningReferences(db.query, { ontologySchema: 'foundation', rdSchema: 'foundation' });
    const host = createWorkbenchActions(db, bridge, roles);
    const shelf = await invoke('cbb', {}, { handler: host.cbb });
    expect(shelf).toMatchObject({ available: true, items: Array.from({ length: 30 }, () => ({ grade: 'A级', finished: 1, boms: 1 })) });
    await expect(invoke('search', { q: '部件', limit: '2' }, { handler: host.search })).resolves.toEqual([
      { id: 'cbb:C1', label: '部件 1', detail: 'C1', path: '/plan/products/catalog/cbb?q=C1' },
      { id: 'cbb:C10', label: '部件 10', detail: 'C10', path: '/plan/products/catalog/cbb?q=C10' },
    ]);
    await expect(invoke('search', { q: '部件 9' }, { handler: host.search })).resolves.toEqual([]);
    await expect(invoke('search', { q: '旧 CBB' }, { handler: host.search })).resolves.toEqual([]);
    await expect(invoke('productReference', { key: 'P1', code: 'P1-1' }, { handler: host.productReference })).resolves.toMatchObject({
      ontologyAvailable: true, rdAvailable: true, models: [{ sap: 'F' }], rdNodes: [{ name: '研发型号', versions: ['V1'] }],
    });
  });

  it('checks active planning roles before searching and only returns chapter metadata', async () => {
    const input = { q: '三年目标' };
    await expect(invoke('search', input, { id: 0 })).rejects.toMatchObject({ status: 401 });
    await expect(invoke('search', input, { id: 5 })).rejects.toMatchObject({ status: 403 });
    await expect(invoke('search', input, { id: 4, role: 'member' })).rejects.toMatchObject({ status: 403 });
    await expect(invoke('search', input, { id: 4, role: 'root', authTokenRole: 'member' })).rejects.toMatchObject({ status: 403 });
    await expect(invoke('search', input)).resolves.toEqual([
      { id: 'chapter:P1:3.1', label: '三年目标', path: '/plan/annual/P1#3.1', detail: '甲线 · 3.1' },
    ]);
    await expect(invoke('search', { q: 'private-identity' })).resolves.toEqual([]);
    await expect(invoke('search', { q: '3.1', limit: '1' })).resolves.toHaveLength(1);
  });

  it('reports the forecast gap, includes the annual commitment chapter and indexes shell results', async () => {
    await expect(invoke('growth', { line: 'P1' })).resolves.toMatchObject({
      reconciliation: [{ forecast: 85, target: 100, difference: -15 }], sections: expect.arrayContaining([expect.objectContaining({ number: '5.1' })]),
    });
    await expect(invoke('search', { q: '甲线' })).resolves.toEqual([expect.objectContaining({ path: '/plan/annual/P1' })]);
    await expect(invoke('search', { q: 'P1-1' })).resolves.toEqual([expect.objectContaining({ path: '/plan/products/catalog?line=L1&model=P1' })]);
    await expect(invoke('search', { q: 'CBB' })).resolves.toEqual([expect.objectContaining({ path: '/plan/products/catalog/cbb?q=CBB-1' })]);
    await expect(invoke('pendingCount')).resolves.toMatchObject({
      count: 1, items: [expect.objectContaining({ id: 'section-confirmation', count: 1 })],
    });
    await expect(invoke('budget', { line: 'P1' })).resolves.toMatchObject({
      sections: expect.arrayContaining([expect.objectContaining({ number: '3.1', status: '已预填' })]),
    });
  });

  it('persists owner edits and their audit with revision checks and locked cells', async () => {
    const shelf = await invoke('cbb');
    expect(await invoke('cbb')).toBe(shelf);
    const previous = await invoke('overview');
    expect(await invoke('overview')).toBe(previous);
    await expect(invoke('overview', {}, { id: 5, role: 'member' })).rejects.toMatchObject({ status: 403 });
    const input = { line: 'P1', section: '5.7', table: 0, revision: 0, edit: { operation: 'set_cells', cells: [{ row: 't0', col: 3, value: '900' }] } };
    await expect(invoke('saveTable', input, { method: 'POST' })).rejects.toMatchObject({ status: 403 });
    await expect(invoke('saveTable', { ...input, edit: { operation: 'set_cells', cells: [{ row: 't1', col: 3, value: '900' }] } },
      { id: 2, method: 'POST' })).rejects.toMatchObject({ status: 400 });
    await expect(invoke('saveTable', input, { id: 2, method: 'POST' })).resolves.toMatchObject({ revision: 1, rows: [{ cells: ['1','测试科目','','900'] }, expect.any(Object)] });
    await expect(invoke('saveTable', input, { id: 2, method: 'POST' })).rejects.toMatchObject({ status: 409 });
    expect(await invoke('overview')).not.toBe(previous);
    const updatedShelf = await invoke('cbb');
    expect(updatedShelf).not.toBe(shelf);
    expect(await invoke('cbb')).toBe(updatedShelf);
    const audit = await fixture.db.query('SELECT actor_name,operation,after_value FROM planning.plan_table_content_audit');
    expect(audit).toMatchObject([{ actor_name: '合成用户', operation: 'set_cells', after_value: { t0: { cells: { 3: { v: '900' } } } } }]);
    const budget = await invoke('budget', { line: 'P1' }, { id: 2 });
    expect(budget).toMatchObject({ canSaveVersion: true, checks: Array.from({ length: 6 }, () => ({ result: '自查' })) });
    const saved = await invoke('saveBudgetVersion', { line: 'P1', phase: 'estimate' }, { id: 2, method: 'POST' }) as { id: string };
    expect(await invoke('cbb')).not.toBe(updatedShelf);
    await expect(invoke('budgetVersion', { line: 'P1', id: saved.id })).resolves.toMatchObject({ phase: 'estimate', chapters: [{ number: '5.7' }] });
    const data = await invoke('aiPackage', { line: 'P1' });
    expect(data).toMatchObject({ unit: { id: 'P1' }, sections: expect.arrayContaining([expect.objectContaining({ number: '5.7' })]) });
    expect(JSON.stringify(data)).not.toContain('private-identity');
  });
  it.each(['planWorkbench', 'planningWorkbench'])('enforces read and write permissions on %s', async (resourceName) => {
    const login = { resourceName };
    const input = { line: 'P1', phase: 'budget' };
    await expect(invoke('units', {}, { login, id: 0 })).rejects.toMatchObject({ status: 401 });
    await expect(invoke('units', {}, { login, id: 5, role: 'member' })).rejects.toMatchObject({ status: 403 });
    await expect(invoke('units', {}, { login })).resolves.toMatchObject([{ id: 'P1' }]);
    await expect(invoke('saveBudgetVersion', input, { login, method: 'POST' })).rejects.toMatchObject({ status: 403 });
    const saved = await invoke('saveBudgetVersion', input, { login, method: 'POST', id: 2 }) as { id: string };
    await expect(invoke('budgetVersion', { line: input.line, id: saved.id }, { login }))
      .resolves.toMatchObject({ phase: input.phase });
  });

  it('uses the same confirmation status for displayed assistant forecasts and their reconciliation', async () => {
    const { pg } = fixture;
    await pg.exec(`
      UPDATE planning.plan_table_contents SET rows =
        '[{"key":"t1","cells":{"5":{"v":"85","src":"assistant"}}}]'
        WHERE line_id = 'P1' AND section_number = '3.15' AND table_index = 1;
      UPDATE planning.plan_sections SET status = '已确认' WHERE scope = 'product_line' AND section_number = '3.15';
    `);
    const expectForecast = async (confirmed: boolean) => {
      // Direct SQL fixture imports bypass the action that normally clears reads.
      actions = createWorkbenchActions(fixture.db, unavailableReferences, roles);
      const { reconciliation, sections } = await invoke('growth', { line: 'P1' }) as Growth;
      const chapter = sections.find(({ number }) => number === '3.15');
      expect(chapter?.status).toBe(confirmed ? '已确认' : '已预填');
      const total = chapter?.tables[1].rows.find(({ key }) => key === 't1');
      expect(total?.cells[5]).toBe('85');
      expect(total?.marks[5]?.pending).toBe(!confirmed);
      expect(reconciliation).toMatchObject([{ forecast: confirmed ? 85 : null, target: 100, difference: confirmed ? -15 : null }]);
    };
    await expectForecast(true);
    await pg.exec(`
      INSERT INTO planning.plan_section_statuses (product_line_id, scope, section_number, status)
        VALUES ('L1', 'product_line', '3.15', '待填');
    `);
    await expectForecast(false);
    await pg.exec("UPDATE planning.plan_section_statuses SET status = '已确认' WHERE product_line_id = 'L1' AND section_number = '3.15'");
    await expectForecast(true);
    await pg.exec(`
      UPDATE planning.plan_section_statuses SET status = '待填' WHERE product_line_id = 'L1' AND section_number = '3.15';
      INSERT INTO planning.plan_line_owner_state (product_line_id, planning_confirmed_sections) VALUES ('L1', '["3.15"]');
    `);
    await expectForecast(true);
  });

  it('includes approved company revenue in the target summary and loads the budget from its declared baseline year', async () => {
    const { pg } = fixture;
    await pg.exec(`
      INSERT INTO planning.planning_lines(line_id,record_id,name,status,position,mcp_plan)
        VALUES ('COMPANY','PLAN-2027-COMPANY','公司','company',0,
          '{"planning_years":{"base":2026,"y1":2027,"y2":2028,"y3":2029},"targets_3y":[
            {"year":2027,"revenue":123,"unit":"万元","caliber":"含税","approval_status":"批准"},
            {"year":2028,"revenue":150,"unit":"万元","caliber":"含税","approval_status":"拟议"},
            {"year":2029,"revenue":0.02,"unit":"亿元","caliber":"含税","approval_status":"批准"}]}');
      INSERT INTO planning.plan_sections
        (scope,section_number,title,kind,stage,group_name,position,tables,guidance_markdown,status,source_type,source_path,source_hash)
        VALUES ('company','2.1','三年目标','table','draft','目标',1,
          '[{"key":"t","columns":["指标","基准年","2027","2028","2029","来源"],
            "templateRows":[["收入·达标","","","","",""]]}]','', '待填','fixture','fixture','fixture'),
        ('company','4.3','费用包','table','draft','预算',2,
          '[{"key":"b","columns":["项目","基准年","来源/状态","公式/参数"],
            "templateRows":[["收入 / 毛利率 / 毛利","","",""],["产品研发 / 产品市场 / 技术服务","","",""],["预算费用包合计","","",""]]}]',
            '', '待填','fixture','fixture','fixture');
      INSERT INTO planning.base_sync_runs (id,table_id,started_at,status) VALUES
        (2,'sample-expense',now(),'ok'), (3,'sample-budgetRatio',now(),'ok');
      INSERT INTO planning.base_sync_records(table_id,record_id,fields,run_id) VALUES
        ('sample-profit','company-26','{"维度":"公司","年度":[{"text":"2026年"}],"月份":"12","实际费用":1,"累计出货额":900}',1),
        ('sample-profit','company-27','{"维度":"公司","年度":"2027","月份":"1","实际费用":1,"累计出货额":80}',1),
        ('sample-profit','line-26','{"维度":"产品线","产品线":"甲线","年度":"2026","月份":"12","累计实际费用":25}',1),
        ('sample-expense','expense-26','{"业务单元":"甲线","费用包分类":"产研","年度":"2026年"," 会计期间 ":12,"金额（人民币）":110000}',2),
        ('sample-expense','expense-27','{"业务单元":"甲线","费用包分类":"产研","年度":"2027"," 会计期间 ":1,"金额（人民币）":990000}',2),
        ('sample-budgetRatio','ratio-26','{"业务单元":"公司","年度":"2026","达标费用包比例":0.25}',3),
        ('sample-budgetRatio','ratio-27','{"业务单元":"公司","年度":"2027","达标费用包比例":0.8}',3);
    `);
    const target = await invoke('targets', { line: 'COMPANY' }) as Targets;
    expect(target.financial?.rows[0].cells[2]).toBe('123 万元');
    expect(target.actual).toMatchObject({ year: 2026, month: 12, revenue: 900 });
    expect(target.tiers).toEqual([
      { tier: '达标', year: 2027, amount: 123, unit: '万元', source: '公司规划正本（已批准）' },
      { tier: '达标', year: 2028, amount: 150, unit: '万元', source: '公司规划正本（拟议）', proposed: true },
      { tier: '达标', year: 2029, amount: 200, unit: '万元', source: '公司规划正本（已批准）' },
    ]);
    await pg.exec(`
      INSERT INTO planning.plan_table_contents(line_id,scope,section_number,table_index,revision,rows)
      VALUES ('COMPANY','company','2.1',0,1,'[{"key":"t0","cells":{"2":{"v":"999","src":"owner"}}},
        {"key":"t1","cells":{"2":{"v":"200","src":"owner"}}}]');
    `);
    // Reload the registration after the out-of-band fixture import.
    actions = createWorkbenchActions(fixture.db, unavailableReferences, roles);
    const withFilledCells = await invoke('targets', { line: 'COMPANY' }) as Targets;
    expect(withFilledCells.tiers).toEqual([...target.tiers, { tier: '挑战', year: 2027, amount: 200, unit: '万元', source: '三年目标表' }]);
    await expect(invoke('overview')).resolves.toMatchObject({
      years: [2027, 2028, 2029],
      company: { id: 'COMPANY', status: 'draft', tiers: withFilledCells.tiers.filter(({ proposed }) => !proposed), sections: [
        { number: '2.1', group: '目标' }, { number: '4.3', group: '预算' },
      ] },
      lines: [{ id: 'P1', status: 'draft', tiers: expect.arrayContaining([{ tier: '达标', year: 2027, amount: 100, unit: '万元', source: '三年目标表' }]) }],
    });
    const chapter = await invoke('chapter', { line: 'COMPANY', section: '4.3' }) as Chapter;
    const table = chapter.tables[0];
    expect(table.columns[1]).toBe('基准年');
    expect(table.rows[0].cells[1]).toContain('900 万元');
    expect(table.rows[0].cells[2]).toContain('2026年1–12月');
    expect(table.rows[1].cells[1]).toContain('11 万元');
    expect(table.rows[2].cells[3]).toContain('达标25%');
    await pg.exec("DELETE FROM planning.base_sync_records WHERE record_id IN ('company', 'company-26')");
    const noBaseline = await invoke('chapter', { line: 'COMPANY', section: '4.3' }) as Chapter;
    expect(noBaseline.tables[0].rows[0].cells[1]).toBe('');
  });

  it('loads 40 grouped annual sections and scopes draft, export, and audit data to the selected line', async () => {
    const { db, pg } = fixture;
    const groups = ['参数', '现状', '三年目标', '人力资源', '年度经营', '风险', '评审'];
    const counts = [1, 6, 19, 2, 9, 2, 1];
    const titles: Record<string, string> = { '1.6': '口径与参数', '2.4': '存在的问题' };
    await pg.exec(`
      INSERT INTO planning.planning_lines(line_id,record_id,product_line_id,name,status,position,mcp_plan,covered_product_line_ids)
        VALUES ('IN','PLAN-2027-IN','L2','乙类产品','active',2,'{"owner":"测试负责人"}','["L2","L3"]'),
          ('PX','PLAN-2027-PX','L4','丙类产品','active',3,'{}','["L4"]');
      INSERT INTO planning.plan_line_owners(product_line_id,union_id) VALUES ('L2','user-fixture');
      INSERT INTO planning.plan_working_versions(kind,legacy_id,product_line_id,record_id,stage,status,body)
        VALUES ('draft',21,'L3',NULL,NULL,'submitted','{"risks":["合并产品线的草稿"]}'),
          ('draft',22,'L4',NULL,NULL,'submitted','{"risks":["其他单元的草稿"]}'),
          ('draft',23,'L2','PLAN-2027-IN','planning-annual','draft','{"state":{"status":"draft"}}');
    `);
    const rows = counts.flatMap((count, index) => Array.from({ length: count }, (_, offset) => ({
      number: index === 0 ? '1.6' : index === 6 ? '7' : (index + 1) + '.' + (offset + 1),
      group: groups[index], position: index * 20 + offset,
    })));
    for (const { number, group, position } of rows) {
      const tables = number === '2.4' ? [{ key: 'issues', columns: ['类型', '问题'], templateRows: [] }] : [];
      await db.query(`INSERT INTO planning.plan_sections
        (scope,section_number,title,kind,stage,group_name,position,tables,guidance_markdown,providers,status,source_type,source_path,source_hash)
        VALUES ('product_line',$1,$2,'table','draft',$3,$4,$5::text::jsonb,'问题分析','["规划中心"]','待填','fixture','fixture','fixture')
        ON CONFLICT (scope, section_number) DO UPDATE SET group_name = EXCLUDED.group_name, position = EXCLUDED.position`,
      [number, titles[number] ?? group + ' ' + number, group, position, JSON.stringify(tables)]);
    }
    await pg.exec(`INSERT INTO planning.plan_section_revisions(change_hash,scope,section_number,before_body,after_body,source_hash)
      VALUES ('fixture','product_line','2.4','{"title":"旧标题"}','{"title":"存在的问题"}','fixture')`);

    const workspace = await invoke('annualWorkspace', { line: 'L3' }) as AnnualWorkspace;
    expect(workspace).toMatchObject({ unit: { id: 'IN', name: '乙类产品' }, owner: '测试负责人', draftCount: 1 });
    expect(workspace.sections).toHaveLength(40);
    expect(groups.map((group) => workspace.sections.filter((row) => row.group === group).length)).toEqual(counts);
    await expect(invoke('annualDrafts', { line: 'IN', page: '1' })).resolves.toMatchObject({
      total: 1, items: [{ id: '21', status: 'submitted', sections: ['6.1'] }],
    });
    await expect(invoke('annualDrafts', { line: 'IN', page: 2 })).resolves.toMatchObject({ total: 1, items: [] });
    await expect(invoke('annualDrafts', { line: 'IN' }, { id: 5 })).rejects.toMatchObject({ status: 403 });
    await expect(invoke('annualHistory', { line: 'IN', section: '2.4 OR true' })).rejects.toMatchObject({ status: 400 });

    const address = { line: 'IN', section: '2.4' };
    const ownerPost = { id: 2, method: 'POST' };
    const read = await invoke('chapter', address) as Chapter;
    expect(read).toMatchObject({ providers: ['规划中心'], canConfirm: false, tables: [{ editable: false }] });
    const added = await invoke('saveTable', { ...address, table: 0, revision: 0, edit: { operation: 'add_row' } }, ownerPost);
    expect(added).toMatchObject({ revision: 1, rows: [{ key: 'n1', deletable: true }] });
    const description = '跨地区客户需要完整说明\n保留长文和换行。';
    const upload = { ...address, table: 0, revision: 1, via: 'upload',
      edit: { operation: 'set_cells', cells: [{ row: 'n1', col: 1, value: description }] } };
    await expect(invoke('saveTable', upload, { method: 'POST' })).rejects.toMatchObject({ status: 403 });
    await expect(invoke('saveTable', upload, ownerPost)).resolves.toMatchObject({ revision: 2, rows: [{ cells: ['', description] }] });

    const templateInput = { ...address, mode: 'template', table: '0' };
    await expect(invoke('annualExport', templateInput)).rejects.toMatchObject({ status: 403 });
    const templateFile = await invoke('annualExport', templateInput, { id: 2 }) as AnnualExportFile;
    expect(await readXlsx(Buffer.from(templateFile.base64, 'base64'))).toEqual([
      ['规划工作台', 'IN', '2.4', '0', '2'], ['行标识', '类型', '问题', null, null], ['n1', null, description, null, null],
    ]);
    const markdown = await invoke('annualExport', { ...address, mode: 'markdown' }) as AnnualExportFile;
    expect(Buffer.from(markdown.base64, 'base64').toString()).toContain('客户需要完整说明<br>保留长文和换行。');
    const lines = await invoke('annualExport', { ...address, mode: 'lines' }) as AnnualExportFile;
    expect(await readSheetNames(Buffer.from(lines.base64, 'base64'))).toHaveLength(6);

    await expect(invoke('confirmChapter', { ...address, revisions: [2] }, { method: 'POST' })).rejects.toMatchObject({ status: 403 });
    await expect(invoke('confirmChapter', { ...address, revisions: [1] }, ownerPost)).rejects.toMatchObject({ status: 409 });
    await expect(invoke('confirmChapter', { ...address, revisions: [2] }, ownerPost)).resolves.toMatchObject({
      status: '已确认', canConfirm: false, tables: [{ editable: false }],
    });
    await expect(invoke('confirmChapter', { ...address, revisions: [2] }, ownerPost)).resolves.toMatchObject({ status: '已确认' });
    await expect(invoke('saveTable', { ...upload, revision: 2 }, ownerPost)).rejects.toMatchObject({ status: 403 });
    const history = await invoke('annualHistory', address) as { items: AnnualHistory[] };
    expect(history.items.map(({ kind, operation }) => [kind, operation])).toEqual(expect.arrayContaining([
      ['section', 'confirm_section'], ['template', 'template_update'], ['table', 'upload_cells'],
    ]));
    expect(history.items.find(({ operation }) => operation === 'upload_cells')?.after).toMatchObject({
      n1: { cells: { 1: { v: description } } },
    });
    await expect(invoke('annualHistory', { ...address, line: 'PX' })).resolves.toMatchObject({ items: [{ kind: 'template' }] });
    await db.query("UPDATE planning.plan_working_versions SET body = '{\"state\":{\"status\":\"in_review\"}}' WHERE legacy_id = 23");
    await expect(invoke('confirmChapter', { ...address, revisions: [2] }, ownerPost)).rejects.toMatchObject({ status: 409 });
  });

  it('includes the displayed review checks and detail items in both chapter exports', async () => {
    const input = { line: 'P1', section: '7' };
    const headers = ['编号', '自查项', '结果', '摘要', '明细项', '说明'];
    const assertExports = async (rows: (string | null)[][], markdownRows: string[]) => {
      const excel = await invoke('annualExport', { ...input, mode: 'chapter' }) as AnnualExportFile;
      const workbook = Buffer.from(excel.base64, 'base64');
      const sheets = await readSheetNames(workbook);
      expect(sheets).toHaveLength(2);
      expect(sheets[1]).toContain('规划自查');
      expect(await readXlsx(workbook, { sheet: sheets[1] })).toEqual([headers, ...rows]);

      const markdown = await invoke('annualExport', { ...input, mode: 'markdown' }) as AnnualExportFile;
      const text = Buffer.from(markdown.base64, 'base64').toString();
      expect(text).toContain('## 规划自查\n\n');
      for (const row of markdownRows) expect(text).toContain(row);
    };
    const draft = await invoke('chapter', input) as Chapter;
    expect(draft.tables).toEqual([]);
    expect(draft.checks).toHaveLength(6);
    await assertExports(
      draft.checks!.map(({ id, title, result, summary }) => [id, title, result, summary, null, null]),
      draft.checks!.map(({ id, title, result, summary }) => `| ${id} | ${title} | ${result} | ${summary} |  |  |`),
    );

    const checks = [{ id: 'C1', title: '四要素复核', result: '待核', summary: '已记录复核意见',
      items: [{ name: '市场 | 客户', detail: '第一行\n第二行' }, { name: '产品', detail: '<待补充>' }] }];
    const { checks: _draftChecks, ...frozen } = draft;
    await fixture.db.query(`INSERT INTO planning.plan_working_versions (kind, legacy_id, record_id, stage, status, body)
      VALUES ('draft',24,'PLAN-2027-P1','planning-annual','in_review',$1::text::jsonb)`, [JSON.stringify({
      state: { status: 'in_review', summary: { checks } }, content: { chapters: [frozen] },
    })]);
    await expect(invoke('chapter', input)).resolves.toMatchObject({ checks, tables: [] });
    await assertExports([
      ['C1', '四要素复核', '待核', '已记录复核意见', '市场 | 客户', '第一行\n第二行'],
      ['C1', '四要素复核', '待核', '已记录复核意见', '产品', '<待补充>'],
    ], [
      '| C1 | 四要素复核 | 待核 | 已记录复核意见 | 市场 \\| 客户 | 第一行<br>第二行 |',
      '| C1 | 四要素复核 | 待核 | 已记录复核意见 | 产品 | &lt;待补充&gt; |',
    ]);
  });
});
