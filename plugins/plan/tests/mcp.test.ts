import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createMcpHandler } from '../src/server/mcp/http';
import { tokenDigest } from '../src/server/mcp/access';
import { postgresFixture } from './postgres-fixture';
import { serverMcpRegistry } from '../../workbench-shell/src/shared/server-registry';
import { createPlanningMcpProvider } from '../src/server/mcp/provider';
import { annualDrafts } from '../src/server/workbench/annual-workspace';
import { ownerUsername } from '../src/server/workbench/annual';

const url = 'http://localhost/api/data/mcp';
const bearer = () => 'pmcp_' + randomBytes(32).toString('base64url');
const owner = bearer();
const revoked = bearer();
const limited = bearer();
let fixture: Awaited<ReturnType<typeof postgresFixture>>;
let handler: ReturnType<typeof createMcpHandler>;

const allowedOrigin = 'https://workbench.example.org';

function rpcRequest(method: string, params?: object, token = owner, origin?: string) {
  return new Request(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`, Accept: 'application/json, text/event-stream',
      'Content-Type': 'application/json', 'MCP-Protocol-Version': '2025-03-26',
      ...(origin === undefined ? {} : { Origin: origin }),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 41, method, ...(params ? { params } : {}) }),
  });
}

function rpc(method: string, params?: object, token = owner, origin?: string) {
  return handler(rpcRequest(method, params, token, origin));
}

async function latestAudit() {
  const [log] = await fixture.db.query('SELECT credential_id, tool, status, error_code FROM planning.plan_call_logs ORDER BY id DESC LIMIT 1');
  return log;
}

const resultData = (response: Record<string, unknown>) => (response.structuredContent as { result: unknown }).result;

beforeAll(async () => {
  fixture = await postgresFixture();
  const { db, pg } = fixture;
  for (const [id, union, token] of [['owner', 'test-owner', owner], ['revoked', 'test-revoked', revoked], ['limited', 'guest-check', limited]]) {
    await db.query('INSERT INTO planning.plan_credentials(id, union_id, token_hash) VALUES ($1,$2,$3)', [id, union, tokenDigest(token)]);
  }
  await pg.exec(`
    ALTER TABLE planning.plan_call_logs ALTER COLUMN created_at DROP DEFAULT;
    UPDATE planning.plan_credentials SET revoked_at = now() WHERE id = 'revoked';
    INSERT INTO planning.planning_lines(line_id,record_id,product_line_id,name,status,position,aliases,
       covered_product_line_ids,mcp_index,mcp_plan)
       VALUES ('P1','PLAN-P1','L1','测试单元','active',1,'["L1"]','["L1"]',
         '{"type":"product_line","lineId":"P1","productLineId":"L1","targetTiers":[]}', '{"line_id":"P1","scope":"product_line"}');
    INSERT INTO planning.plan_line_owners(product_line_id, union_id) VALUES ('L1','test-owner');
    INSERT INTO planning.plan_sections(scope,section_number,title,kind,stage,group_name,position,guidance_markdown,status,source_type,source_path,source_hash)
      VALUES ('product_line','3.1','三年目标','table','draft','目标',1,'','待填','库内填写','fixture','fixture');
    UPDATE planning.plan_sections SET tables = '[
      {"key":"3.1-table-1","columns":["指标","基准年","目标"],"templateRows":[["收入","",""]]},
      {"key":"3.1-table-2","columns":["类型","说明"],"templateRows":[["<挑战/机遇>",""]]}
    ]' WHERE scope = 'product_line' AND section_number = '3.1';
    INSERT INTO planning.plan_section_methods(scope,section_number,title,topic_ids,questions_markdown,position)
      VALUES ('product_line','3.1','三年目标','["growth"]','增长来自哪里？',1);
    INSERT INTO planning.plan_method_topics(topic_id,name,scopes,body_markdown,position)
      VALUES ('growth','增长','["product_line"]','按基期逐年分解。',1),
             ('resources','资源','["research"]','确定投入。',2);
    INSERT INTO planning.plan_table_contents (line_id,scope,section_number,table_index,revision,rows)
      VALUES ('P1','product_line','3.1',0,2,'[{"key":"t0","cells":{"2":{"v":"100","src":"owner","name":"产品线负责人","union_id":"never-return"}}}]');
    INSERT INTO planning.plan_architecture_versions(line_id,view,revision,ops,baseline,updated_by)
      VALUES ('P1','line1',1,'[{"op":"rename","kind":"family","id":"f1","name":"新产品族"}]',
        '[{"id":"f1","kind":"family","name":"测试产品族","status":"现售","note":"","parent":null,"platforms":[]}]','产品线负责人');
    INSERT INTO planning.plan_catalog_versions(line_id,product_line,revision,ops,baseline,updated_by)
      VALUES ('P1','L1',2,'[{"op":"tags","id":"p1","tags":["样例"],"maturity":"M2"}]',
        '{"statuses":["现售"],"families":[{"code":"P1.01","name":"测试产品类"}],"series":[],"products":[
          {"id":"p1","name":"测试产品","code":"P1","family":"P1.01","series":null,"status":"现售","note":"","origin":"catalog"}]}','产品线负责人');
    INSERT INTO planning.plan_assets(kind,legacy_key,title,projection) VALUES
      ('compatibility','line-extra-P1','产品线兼容读取','{"foundation":{"name":"测试产品线"},"check":{"validation":{"ok":true},"checks":[]},"markets":[{"line_id":"P1","industryName":"测试行业"}]}'),
      ('compatibility','market-cells-1','市场总览','{"rows":[
        {"cell_key":"A1|CI-qa","application_id":"A1","application_name":"测试应用","industry_id":"CI-qa","industry_name":"测试行业","product_line_ids":["L1"],"coverage_gap":true},
        {"cell_key":"A1|CI-2","application_id":"A1","application_name":"测试应用","industry_id":"CI-2","industry_name":"其他行业","product_line_ids":["L1"],"coverage_gap":false}],
        "details":{"A1|CI-qa":{"competitors":[{"name":"样例对手"}]}},
        "aliases":{"application":{"A1":["A0","旧应用名"]}},"units":{"money":"亿元人民币"},"notice":"工作估算","meta":{}}'),
      ('compatibility','market-cells-2','二级市场','{"rows":[{"cell_key":"A1.1@A1|CI-qa",
        "parent_cell_key":"A1|CI-qa","application_id":"A1.1","application_name":"子应用","application_group_id":"A1","industry_id":"CI-qa",
        "industry_name":"测试行业","product_line_ids":["L1"]}],"units":{},"notice":"工作估算","meta":{}}');
  `);
  handler = createMcpHandler(db, {
    member: async (id) => ['test-owner', 'guest-check'].includes(id),
    trustedOrigins: [allowedOrigin],
  });
});
afterAll(async () => { await fixture?.close(); });

describe('legacy streamable HTTP MCP contract', () => {
  it('rejects absent, invalid, revoked and unapproved credentials and records a safe audit event', async () => {
    expect((await rpc('tools/list', undefined, '')).status).toBe(401);
    expect((await rpc('tools/list', undefined, bearer())).status).toBe(401);
    expect((await rpc('tools/list', undefined, revoked)).status).toBe(401);
    const blocked = createMcpHandler(fixture.db, { member: async () => false });
    expect((await blocked(new Request(url, { headers: { authorization: `Bearer ${owner}` } }))).status).toBe(403);

    const response = await rpc('tools/call', { name: 'untrusted-operation', arguments: { confidential: 'opaque-value' } });
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const body = await response.json();
    expect(body.result.structuredContent.error.code).toBe('TOOL_NOT_FOUND');
    const [log] = await fixture.db.query('SELECT tool,status,error_code FROM planning.plan_call_logs WHERE credential_id=$1 ORDER BY id DESC LIMIT 1', ['owner']);
    expect(log).toEqual({ tool: 'tool:unknown', status: 'error', error_code: 'TOOL_NOT_FOUND' });
  });

  it('permits trusted and missing Origin headers and audits other origins as denied', async () => {
    expect((await rpc('ping')).status).toBe(200);
    expect((await rpc('ping', undefined, owner, allowedOrigin)).status).toBe(200);
    for (const origin of ['', 'null', 'https://other.example.org', `${allowedOrigin}/path`, `${allowedOrigin}, https://other.example.org`]) {
      const response = await rpc('ping', undefined, owner, origin);
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ error: { data: { code: 'INVALID_ORIGIN' } } });
      expect(await latestAudit()).toEqual({ credential_id: 'owner', tool: 'http:origin', status: 'denied', error_code: 'INVALID_ORIGIN' });
    }
    expect(() => createMcpHandler(fixture.db, { trustedOrigins: ['*'] })).toThrow('PLANNING_MCP_ALLOWED_ORIGINS');
  });

  it('rejects anonymous and invalid credentials from untrusted origins without inserting audit rows', async () => {
    const origin = 'https://other.example.org';
    const count = () => fixture.db.query('SELECT count(*)::int AS count FROM planning.plan_call_logs');
    const before = await count();
    const query = vi.fn(async () => { throw new Error('unexpected database query'); });
    const transaction = vi.fn(async () => { throw new Error('unexpected transaction'); });
    const handle = createMcpHandler({ query, transaction }, { trustedOrigins: [] });
    const response = await handle(new Request(url, { method: 'POST', headers: { Origin: origin } }));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { data: { code: 'INVALID_ORIGIN' } } });
    expect(query).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
    expect((await rpc('ping', undefined, bearer(), origin)).status).toBe(403);
    expect((await rpc('ping', undefined, revoked, origin)).status).toBe(403);
    expect(await count()).toEqual(before);
  });

  it('keeps the Origin rejection at 403 when audit storage fails', async () => {
    const transaction = vi.fn().mockRejectedValue(new Error('audit unavailable'));
    const handle = createMcpHandler({ query: fixture.db.query, transaction }, { trustedOrigins: [] });
    const response = await handle(rpcRequest('ping', undefined, owner, 'https://other.example.org'));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { data: { code: 'INVALID_ORIGIN' } } });
    expect(transaction).toHaveBeenCalledOnce();
  });

  it.each([true, false])('audits HTTP 200 JSON-RPC method errors with JSON response mode %s', async (enableJsonResponse) => {
    const handle = createMcpHandler(fixture.db, { member: async () => true, enableJsonResponse });
    const response = await handle(rpcRequest('unknown-method'));
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain(enableJsonResponse ? 'application/json' : 'text/event-stream');
    const body = enableJsonResponse
      ? await response.json()
      : JSON.parse((await response.text()).split('\n').find((line) => line.startsWith('data: {'))!.slice(6));
    expect(body).toMatchObject({ error: { code: -32601 } });
    expect(await latestAudit()).toEqual({ credential_id: 'owner', tool: 'rpc:unknown', status: 'error', error_code: 'JSON_RPC_-32601' });
  });

  it('serves all fourteen read tools to the official client and retains both result encodings', async () => {
    const client = new Client({ name: 'planning-fixture', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { Authorization: `Bearer ${owner}` } },
      fetch: (input, init) => handler(new Request(input, init)),
    });
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(14);
      expect(tools.every(({ annotations }) => annotations?.readOnlyHint === true)).toBe(true);
      const call = async (name: string, args: Record<string, unknown> = {}) => {
        const response = await client.callTool({ name, arguments: args });
        expect(response.isError).not.toBe(true);
        const content = response.content as { type: 'text'; text: string }[];
        const data = resultData(response);
        expect(JSON.parse(content[0].text)).toEqual(data);
        return data;
      };
      expect(await call('planning_list_lines')).toEqual([expect.objectContaining({ lineId: 'P1', ownerIds: ['test-owner'], targetTiers: [{ tier: '达标', year: 2027, amount: 100, unit: '万元', source: '三年目标表' }] })]);
      const plan = await call('planning_get_plan', { line_id: 'L1' }) as Record<string, unknown>;
      expect(plan).toMatchObject({
        line_id: 'P1', target_tiers: [expect.objectContaining({ amount: 100 })], table_contents: [{ section: '3.1', revision: 2, rows: [{ cells: { '2': { value: '100', source: 'owner', by: '产品线负责人', at: '' } } }] }],
      });
      expect(await call('planning_check', { line_id: 'P1', draft: plan })).toEqual({ validation: { ok: true }, checks: [] });
      expect(await call('planning_get_foundation', { line_id: 'P1' })).toEqual({ name: '测试产品线' });
      expect(await call('planning_list_markets', { line_id: 'P1', limit: 100 })).toEqual({
        total: 1, nextOffset: null, rows: [{ line_id: 'P1', industryName: '测试行业' }],
      });
      expect(await call('planning_list_markets', { industry_root_name: null })).toMatchObject({ total: 0 });
      expect(await call('planning_get_architecture', { line_id: 'P1', version: 'baseline' })).toMatchObject({ nodes: [{ name: '测试产品族' }] });
      expect(await call('planning_get_architecture', { line_id: 'P1', version: 'owner' })).toMatchObject({ can_edit: false, ops: [], revision: 1, nodes: [{ name: '新产品族' }] });
      expect(await call('planning_diff_architecture', { line_id: 'P1' })).toMatchObject({ counts: { changed: 1 }, changes: [{ was: { name: '测试产品族' } }] });
      expect(await call('planning_get_catalog', { line_id: 'P1', version: 'baseline', family: 'P1.01' })).toMatchObject({ version: 'ssot', source: 'planning_archive', products: [{ id: 'p1' }] });
      expect(await call('planning_get_catalog', { line_id: 'L1', version: 'owner' })).toMatchObject({ version: 'ssot', can_edit: false, ops: [], products: [{ tags: ['样例'], maturity: 'M2' }] });
      expect(await call('planning_diff_catalog', { line_id: 'P1' })).toMatchObject({ changes: [], counts: { changed: 0 }, deprecated_notice: expect.any(String) });
      expect(await call('planning_list_market_cells', { application: '旧应用名', line_id: 'L1', limit: 1 })).toMatchObject({
        total: 2, nextOffset: 1, rows: [{ cell_key: 'A1|CI-qa' }], units: { money: '亿元人民币' },
      });
      expect(await call('planning_list_market_cells', { level: 2, application: 'A1.1@A1' })).toMatchObject({
        level: 2, total: 1, nextOffset: null, rows: [{ cell_key: 'A1.1@A1|CI-qa' }],
      });
      expect(await call('planning_get_market_cell', { cell_key: 'A1|CI-qa' })).toMatchObject({
        cell_key: 'A1|CI-qa', competitors: [{ name: '样例对手' }],
      });
      expect(await call('planning_get_template', { template_id: 'product_line' })).toMatchObject({
        sections: [{ section_id: '3.1', title: '三年目标' }],
      });
      expect(await call('planning_get_method')).toMatchObject({ topics: [{ topic_id: 'growth' }, { topic_id: 'resources' }] });
      expect(await call('planning_get_cells', { line_id: 'P1', section: '3.1', table: 0 })).toMatchObject({
        tables: [{ revision: 2, editable: false, can_add_row: false }],
      });
      const denied = await client.callTool({ name: 'planning_write_catalog', arguments: {} });
      expect(denied).toMatchObject({ isError: true, structuredContent: { error: { code: 'TOOL_NOT_FOUND' } } });
      const invalid = await client.callTool({ name: 'planning_list_market_cells', arguments: { level: 2, gaps_only: true } });
      expect(invalid).toMatchObject({ isError: true, structuredContent: { error: { code: 'INVALID_ARGUMENTS' } } });
    } finally {
      await client.close();
    }
  }, 20_000);

  it('reserves exactly 60 in a rolling minute and rejects unsupported HTTP methods', async () => {
    await fixture.db.query(`INSERT INTO planning.plan_call_logs(credential_id, tool, status, created_at)
      SELECT 'limited','rpc:ping','success',now() FROM generate_series(1,59)`);
    await fixture.db.query(`INSERT INTO planning.plan_call_logs(credential_id, tool, status, created_at)
      VALUES ('limited','rpc:ping','success',now()-interval '61 seconds')`);
    const results = await Promise.all([rpc('ping', undefined, limited), rpc('ping', undefined, limited)]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 429]);
    expect(results.find(({ status }) => status === 429)?.headers.get('retry-after')).toBe('60');
    let bodyReads = 0;
    const body = new ReadableStream<Uint8Array>({ pull() { bodyReads++; } }, { highWaterMark: 0 });
    const request = new Request(url, {
      method: 'POST', headers: { Authorization: `Bearer ${limited}` }, body, ...{ duplex: 'half' as const },
    });
    expect((await handler(request)).status).toBe(429);
    expect(bodyReads).toBe(0);
    const count = () => fixture.db.query("SELECT count(*)::int AS count FROM planning.plan_call_logs WHERE credential_id = 'limited'");
    const before = await count();
    expect((await rpc('ping', undefined, limited, 'https://other.example.org')).status).toBe(403);
    expect(await count()).toEqual(before);
    expect((await handler(new Request(url, { headers: { Authorization: `Bearer ${owner}` } }))).status).toBe(405);
  });
});

describe('shared planning MCP tools', () => {
  const registry = serverMcpRegistry({ resourceManager: {} });
  beforeAll(async () => {
    await fixture.pg.exec(`
      INSERT INTO planning.plan_provider_editors(provider, union_id) VALUES ('协作组','section-provider');
      INSERT INTO planning.plan_sections(scope,section_number,title,kind,stage,group_name,position,guidance_markdown,
        status,source_type,source_path,source_hash,providers,tables)
      VALUES ('product_line','4.1','费用','table','draft','费用',2,'','待填','库内填写','fixture','fixture','["协作组"]',
        '[{"key":"cost","columns":["指标","金额"],"templateRows":[["毛利额",""],["费用",""]]}]');
    `);
    return registry.register(createPlanningMcpProvider(fixture.db, undefined, async id => id === '13'
      ? { username: ownerUsername('section-provider') }
      : { unionId: id === '11' ? 'test-owner' : 'other-editor' }));
  });

  async function call(name: string, args: Record<string, unknown>, role = 'planning_reader', userId = '11') {
    const actor = {
      userId, numericUserId: Number(userId), displayName: '测试', roles: [role],
      keyId: 'fixture', keyPrefix: 'unit', keyName: 'unit',
    };
    const resolved = registry.resolveTool(name, actor);
    if (resolved.status !== 'ok') throw new Error(resolved.status);
    return resolved.tool.execute(args, { actor, signal: new AbortController().signal });
  }

  it('resolves both market axes and reads second-level detail including parent competitors', async () => {
    const detail = await call('plan_get_market_cell', { application: '旧应用名', industry: '测试行业' });
    expect(detail).toEqual(await call('planning_get_market_cell', { cell_key: 'A1|CI-qa' }));
    expect(await call('plan_get_market_cell', { level: 2, application: 'A1.1@A1', industry: 'CI-qa' }))
      .toMatchObject({ cell_key: 'A1.1@A1|CI-qa', parentCompetitors: [{ name: '样例对手' }] });
  });

  it('uses dynamic template keys, layout options and scoped method topics', async () => {
    expect(await call('plan_get_template', { scope: 'product_line', section_id: '3.1', template_id: '3.1-table-2' }))
      .toEqual({ sections: [expect.objectContaining({
        scope: 'product_line', section_id: '3.1', tables: [expect.objectContaining({
          index: 1, key: '3.1-table-2', columns: ['类型', '说明'], options: { 0: ['挑战', '机遇'] },
        })],
      })] });
    expect(await call('plan_get_method', { scope: 'product_line', section: '3.1', topic: 'growth' }))
      .toMatchObject({
        sections: [{ title: '三年目标', questions: '增长来自哪里？', topic_ids: ['growth'] }],
        topics: [{ topic_id: 'growth', description: '按基期逐年分解。' }],
      });
    expect(await call('plan_get_method', { scope: 'sales' })).toMatchObject({
      topics: expect.arrayContaining([expect.objectContaining({ topic_id: 'baseline', description: expect.any(String) })]),
    });
  });

  it('projects only public cell fields and derives edit and add permissions for each caller', async () => {
    const args = { line_id: 'L1', section: '3.1' };
    const data = await call('plan_get_cells', args, 'planning_editor');
    expect(data).toMatchObject({
      line_id: 'P1', tables: [
        { table: 0, revision: 2, editable: true, can_add_row: false, rows: [{ key: 't0', cells: [
          { value: '收入', source: 'base', locked: true },
          { value: '', source: 'base', locked: false },
          { value: '100', source: 'owner', locked: false },
        ] }] },
        { table: 1, revision: 0, editable: true, can_add_row: true },
      ],
    });
    expect(JSON.stringify(data)).not.toContain('never-return');
    for (const [role, id] of [['planning_reader', '11'], ['planning_editor', '12']]) {
      expect(await call('planning_get_cells', { ...args, table: 1 }, role, id))
        .toMatchObject({ tables: [{ table: 1, editable: false, can_add_row: false }] });
    }
    expect(await call('plan_get_cells', { ...args, table: 1 }, 'planning_admin'))
      .toMatchObject({ tables: [{ editable: true, can_add_row: true }] });
  });

  it.each([
    ['plan_get_market_cell', {}],
    ['plan_get_market_cell', { application: 'A1' }],
    ['plan_get_market_cell', { level: 3, cell_key: 'A1|CI-qa' }],
    ['plan_get_market_cell', { cell_key: 'bad' }],
    ['plan_get_market_cell', { cell_key: 'A1|CI-qa', industry: 'CI-qa' }],
    ['plan_get_template', { template_id: ' ' }],
    ['plan_get_template', { scope: 'other' }],
    ['plan_get_template', { section_id: 3 }],
    ['plan_get_method', { topic: [] }],
    ['plan_get_method', { section: 'invalid' }],
    ['plan_get_cells', { line_id: 'P1' }],
    ['plan_get_cells', { section: '3.1' }],
    ['plan_get_cells', { line_id: 'P1', section: '3.1', table: -1 }],
    ['plan_get_cells', { line_id: 'P1', section: '3.1', roles: ['root'] }],
  ] as const)('rejects invalid arguments for %s %j', async (name, args) => {
    await expect(call(name, args)).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS' });
  });

  it.each([
    ['plan_get_market_cell', { cell_key: 'A1|absent' }],
    ['plan_get_template', { section_id: '9.9' }],
    ['plan_get_method', { scope: 'product_line', topic: 'resources' }],
    ['plan_get_cells', { line_id: 'absent', section: '3.1' }],
    ['plan_get_cells', { line_id: 'P1', section: '3.1', table: 2 }],
  ] as const)('reports missing data for %s %j', async (name, args) => {
    await expect(call(name, args)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  const address = { line_id: 'P1', section: '3.1', table: 0, expected_revision: 2 };
  const write = { ...address, operation: 'set_cells', cells: [{ row: 't0', col: 2, value: '120' }] };
  const submit = { line_id: 'P1', draft: { line_id: 'P1', scope: 'product_line' } };

  it('refuses both writes outside the assigned unit and rejects caller-supplied identities', async () => {
    for (const [name, args] of [['plan_write_cells', write], ['plan_submit_draft', submit]] as const) {
      await expect(call(name, args, 'planning_editor', '12')).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(call(name, args, 'planning_approver')).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(call(name, { ...args, unionId: 'test-owner' }, 'planning_editor', '12'))
        .rejects.toMatchObject({ code: 'INVALID_ARGUMENTS' });
    }
  });

  it('limits a provider identified by host username to its assigned chapter and protects calculated cells', async () => {
    const cost = { ...write, section: '4.1', expected_revision: 0, cells: [{ row: 't0', col: 1, value: '30' }] };
    await expect(call('plan_write_cells', write, 'planning_editor', '13')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call('plan_submit_draft', submit, 'planning_editor', '13')).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(call('plan_write_cells', cost, 'planning_editor', '13')).rejects.toThrow('计算格不能修改');
    await expect(call('plan_write_cells', { ...cost, cells: [{ row: 't1', col: 1, value: '30' }] }, 'planning_editor', '13'))
      .resolves.toMatchObject({ revision: 1 });
  });

  it('rejects malformed edits, stale revisions and locked cells before saving and auditing by table name', async () => {
    for (const patch of [{ expected_revision: undefined }, { expected_revision: -1 }, { expected_revision: 1.5 },
      { cells: [] }, { cells: [{ row: 't0', col: 2, value: '120', by: 'other' }] }, { operation: 'delete_row' },
      { operation: 'add_row' }, { operation: 'replace' }, { table: -1 }, { table: '' }]) {
      await expect(call('plan_write_cells', { ...write, ...patch }, 'planning_editor')).rejects.toMatchObject({ code: 'INVALID_ARGUMENTS' });
    }
    await expect(call('plan_write_cells', { ...write, expected_revision: 1 }, 'planning_editor'))
      .rejects.toMatchObject({ code: 'CONFLICT', status: 409 });
    await expect(call('plan_write_cells', { ...write, cells: [...write.cells, { row: 't0', col: 0, value: '替换' }] }, 'planning_editor'))
      .rejects.toThrow('计算格不能修改');
    const audit = () => fixture.db.query(`SELECT union_id, actor_name, operation, revision::int, before_value, after_value
      FROM planning.plan_table_content_audit WHERE line_id = 'P1' AND section_number = '3.1' AND table_index = 0`);
    expect(await audit()).toEqual([]);
    await expect(call('planning_write_cells', { ...write, table: '财务目标' }, 'planning_editor'))
      .resolves.toMatchObject({ table: 0, revision: 3 });
    await expect(call('plan_write_cells', write, 'planning_editor')).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(await audit()).toMatchObject([{ union_id: 'test-owner', actor_name: '测试', operation: 'set_cells', revision: 3,
      before_value: { t0: { cells: { 2: { v: '100' } } } }, after_value: { t0: { cells: { 2: { v: '120' } } } } }]);
    expect(await call('plan_get_cells', { line_id: 'P1', section: '3.1', table: 0 }))
      .toMatchObject({ tables: [{ revision: 3, rows: [{ cells: [{ value: '收入' }, { value: '' }, { value: '120' }] }] }] });
  });

  it('adds and deletes a free row using successive revisions', async () => {
    const free = { ...address, table: 1, expected_revision: 0 };
    await expect(call('plan_write_cells', { ...free, operation: 'add_row' }, 'planning_editor'))
      .resolves.toMatchObject({ revision: 1 });
    await expect(call('plan_write_cells', { ...free, expected_revision: 1, operation: 'delete_row', row: 'n1' }, 'planning_editor'))
      .resolves.toMatchObject({ revision: 2 });
  });

  it('requires a passing check, records the authenticated submitter and leaves the official plan and review untouched', async () => {
    const { query } = fixture.db;
    const read = () => call('plan_get_plan', { line_id: 'P1' });
    const draft = await read();
    await expect(call('plan_submit_draft', { ...submit, draft: { ...submit.draft, actor: '假冒' } }, 'planning_editor'))
      .rejects.toMatchObject({ code: 'INVALID_ARGUMENTS' });
    const setCheck = (ok: boolean) => query(`UPDATE planning.plan_assets
      SET projection = jsonb_set(projection, '{check,validation,ok}', to_jsonb($1::boolean)) WHERE legacy_key = 'line-extra-P1'`, [ok]);
    await setCheck(false);
    try {
      await expect(call('plan_submit_draft', { line_id: 'P1', draft }, 'planning_editor'))
        .rejects.toMatchObject({ code: 'DRAFT_CHECK_FAILED' });
      expect(await query('SELECT kind FROM planning.plan_working_versions')).toEqual([]);
    } finally { await setCheck(true); }
    const result = await call('planning_submit_draft', { line_id: 'P1', draft }, 'planning_editor') as { draft_id: string };
    expect(result.draft_id).toMatch(/^\d+$/);
    expect(await annualDrafts(query, { name: '旁观者', roles: ['planning_reader'] }, 'P1', 1))
      .toMatchObject({ total: 1, items: [{ id: result.draft_id, submitter: '测试' }] });
    expect(await query('SELECT kind, stage, record_id, union_id, body FROM planning.plan_working_versions'))
      .toEqual([{ kind: 'draft', stage: null, record_id: 'PLAN-P1', union_id: 'test-owner', body: Object.assign({}, draft, { actor: '测试' }) }]);
    expect(await query("SELECT union_id, row_ids, after_value FROM planning.plan_line_owner_audit WHERE operation = 'submit_draft'"))
      .toMatchObject([{ union_id: 'test-owner', row_ids: [result.draft_id], after_value: { actorId: '11' } }]);
    expect(await read()).toEqual(draft);
  });
});
