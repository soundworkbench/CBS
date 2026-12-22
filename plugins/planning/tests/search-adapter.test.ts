import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Query, Row } from '../src/server/database';
import { directPlanningReferences } from '../src/server/ontology';
import { searchPlanning } from '../src/server/workbench/adapters';
import { searchCatalog } from '../src/server/workbench/catalog-search';
import { searchContactPatterns } from '../src/server/workbench/search-visibility';
import { hasContactData } from '../../workbench-shell/src/shared/registration';
import { planningRegistration } from '../src/shared/workbench';
import { postgresFixture } from './postgres-fixture';

let fixture: Awaited<ReturnType<typeof postgresFixture>>;
beforeAll(async () => {
  fixture = await postgresFixture();
  await fixture.pg.exec(`
    INSERT INTO planning.planning_lines (line_id,record_id,product_line_id,name,status,position,is_active,aliases)
    SELECT 'U'||i,'R'||i,'L'||i,'测试单元'||i,'active',i,true,'["单元别名"]' FROM generate_series(1,10)i;
    INSERT INTO planning.planning_lines (line_id,record_id,product_line_id,name,status,position,is_active)
    VALUES ('OFF','OFF','L1','隐藏单元','active',0,false), ('OLD','OLD','L1','隐藏归档','archived',0,true);
    INSERT INTO planning.plan_catalog_versions(line_id,product_line,baseline)
    SELECT line_id,'L1','{"products":[{"id":"S","name":"隐藏版本"}]}' FROM planning.planning_lines
    WHERE line_id IN ('OFF','OLD','U9');
    INSERT INTO planning.plan_catalog_versions(line_id,product_line,baseline,ops)
    SELECT 'U'||i,'L'||i,jsonb_build_object('families','[{"code":"F","name":"系列"}]'::jsonb,'series','[]'::jsonb,
      'products',(SELECT jsonb_agg(jsonb_build_object('id','P'||j,'name','测试型号'||j,'code','P1-'||j,
        'family','F','note',repeat('不搜索备注',30)) ORDER BY j) FROM generate_series(1,1000)j)),
      '[{"op":"remove","id":"P1"},{"op":"rename","id":"P2","name":"过时版本"},{"op":"rename","id":"P2","name":"最终版本"},
        {"op":"add","id":"P3","family":"F","name":"隐藏重复"},{"op":"add","id":"N","family":"missing","name":"隐藏失效"},
        {"op":"add","id":"A+1","family":"F","name":"新增产品"},{"op":"rename","id":"A+1","name":"新增改名"}]'
    FROM generate_series(1,5)i;
    INSERT INTO planning.plan_architecture_versions(line_id,view,baseline)
    SELECT 'U1','line2',jsonb_agg(jsonb_build_object('id','C'||i,'name','测试组件'||i,'kind','cbb')) FROM generate_series(1,40)i;
    INSERT INTO planning.plan_architecture_versions(line_id,view,baseline)
    VALUES ('OFF','line2','[{"kind":"cbb","id":"S","name":"隐藏组件"}]');
    INSERT INTO planning.plan_sections(scope,section_number,title,kind,stage,group_name,position,guidance_markdown,status,source_type,source_path,source_hash)
    SELECT 'product_line',i,'测试章节'||i,'table','draft','目标',i,'','','','','' FROM generate_series(1,40)i;
  `);
  const literal = "A特殊%_\\'字符";
  await fixture.db.query(`UPDATE planning.planning_lines SET name = $1 WHERE line_id = 'U10'`, [literal]);
  await fixture.db.query(`UPDATE planning.plan_catalog_versions SET baseline = jsonb_set(baseline,'{products,2,name}',to_jsonb($1::text))
    WHERE line_id = 'U1'`, [literal]);
  await fixture.db.query(`UPDATE planning.plan_architecture_versions SET baseline = baseline ||
    jsonb_build_array(jsonb_build_object('id','Z','kind','cbb','name',$1::text)) WHERE line_id = 'U1'`, [literal]);
});
afterAll(async () => { await fixture?.close(); });

function measuredSearch(db = fixture.db) {
  let calls = 0, catalogCalls = 0, active = 0, peak = 0;
  const query: Query = async (statement, bind) => {
    calls++;
    if (statement.includes('planning.plan_catalog_versions')) catalogCalls++;
    peak = Math.max(peak, ++active);
    try { return await db.query(statement, bind); } finally { active--; }
  };
  const refs = directPlanningReferences(query);
  const search = (text: string, limit?: number) => searchPlanning(query, refs, text, limit);
  return { search, stats: () => ({ calls, catalogCalls, peak }) };
}

it('short-circuits empty input and stops querying once the requested limit is full', async () => {
  const { search, stats } = measuredSearch();
  for (const text of ['', '  \n\t　']) expect(await search(text)).toEqual([]);
  expect(await search('测试', 0)).toEqual([]);
  expect(stats().calls).toBe(0);
  expect(await search(' 单元别名 ', 1)).toEqual([{ id: 'unit:U1', label: '测试单元1', detail: '规划单元', path: '/planning/annual/U1' }]);
  expect(stats().calls).toBe(1);
});

it('preserves owner edits and active version precedence across lines', async () => {
  const { search } = measuredSearch();
  for (const text of ['隐藏', '过时版本', '不搜索备注', '新增产品']) expect(await search(text)).toEqual([]);
  expect(await search('最终版本', 1)).toEqual([
    { id: 'model:L1:P2', label: '最终版本', path: '/planning/products/catalog?line=L1&model=P2', detail: 'P1-2' },
  ]);
  expect(await search('新增改名', 1)).toEqual([
    { id: 'model:L1:A+1', label: '新增改名', path: '/planning/products/catalog?line=L1&model=A%2B1', detail: '产品型号' },
  ]);
  expect((await search('p1-', 2)).map(({ id }) => id)).toEqual(['model:L1:P2', 'model:L1:P3']);
  expect(await search('测试组件9')).toEqual([]);
});

it('treats SQL wildcards, backslashes and quotes literally in each search source', async () => {
  const { search } = measuredSearch();
  for (const text of ['%', '_', '\\', "'", "%_\\'"]) {
    expect((await search(text)).map(({ id }) => id)).toEqual(['unit:U10', 'model:L1:P3', 'cbb:Z']);
  }
  expect(await search("' OR true --")).toEqual([]);
});

it('serializes adapter queries and caps the four groups on 5,000 models', async () => {
  const { search, stats } = measuredSearch();
  const adapter = planningRegistration({ searchAdapter: (text) => search(text) }).searchAdapter!;
  const start = performance.now();
  const hits = await adapter('测试');
  const elapsed = performance.now() - start;
  expect(stats().peak).toBe(1);
  expect(stats().calls).toBeLessThanOrEqual(6);
  expect(hits.map(({ id }) => id.split(':')[0])).toEqual([
    ...Array(8).fill('unit'), ...Array(12).fill('model'), ...Array(8).fill('cbb'), 'chapter', 'chapter',
  ]);
  if (process.env.PLANNING_CI_POSTGRES_PORT) expect(elapsed).toBeLessThan(200);
  expect(await search('测试', 500)).toHaveLength(30);
  expect(await search('测试', 21)).toHaveLength(21);
});

it('charges the limit only for shell-safe results when two units share an alias', async () => {
  await fixture.db.query(`INSERT INTO planning.planning_lines(line_id,record_id,name,status,position,aliases)
    VALUES ('F1','RF1','private@example.org','function',1,'["共同别名"]'),
           ('F2','RF2','公开单元','function',2,'["共同别名"]')`);
  const { search, stats } = measuredSearch();
  expect(await search('共同别名', 1)).toEqual([
    { id: 'unit:F2', label: '公开单元', path: '/planning/annual/F2', detail: '规划单元' },
  ]);
  expect(stats().calls).toBe(1);
});

it('matches both stored and displayed zeroes in chapter numbers', async () => {
  await fixture.db.query(`INSERT INTO planning.plan_sections(scope,section_number,title,kind,stage,group_name,position,
    guidance_markdown,status,source_type,source_path,source_hash)
    VALUES ('product_line','〇.1','导言','table','draft','目标',0,'','','','','')`);
  const { search } = measuredSearch();
  for (const q of ['0.1', '〇.1']) {
    expect(await search(q, 1)).toEqual([
      { id: 'chapter:U1:〇.1', label: '导言', path: '/planning/annual/U1#0.1', detail: '测试单元1 · 〇.1' },
    ]);
  }
});

it('keeps only the last baseline value at the original ID position and respects placement at add time', async () => {
  await fixture.db.query(`UPDATE planning.plan_catalog_versions SET baseline = '{
    "families":[],"series":[],"products":[
      {"id":"D","code":"D-old","name":"重复旧名"},{"id":"E","name":"重复中间"},{"id":"D","name":"重复新名"}]}',
    ops = '[
      {"op":"add","id":"D","name":"重复冲突","family":"F"},
      {"op":"add","id":"N","name":"重复过早","family":"F"},
      {"op":"add","id":"F","kind":"family","name":"类别"},
      {"op":"add","id":"S","kind":"series","name":"系列","family":"F"},
      {"op":"add","id":"N","name":"重复有效","family":"F","series":"S"},
      {"op":"remove","id":"S","kind":"series"},
      {"op":"add","id":"M","name":"重复过晚","family":"F","series":"S"},
      {"op":"add","id":"R","name":"重复已删","family":"F"},
      {"op":"remove","id":"R"}
    ]' WHERE line_id = 'U5'`);
  const { search } = measuredSearch();
  expect((await search('重复')).map((hit) => hit.label)).toEqual(['重复新名', '重复中间', '重复有效']);
  expect(await search('D-old')).toEqual([]);
  expect(await search('重复旧名')).toEqual([]);
});

it('skips 5,000 additions when full and projects only the remaining matches in PostgreSQL', async () => {
  const { db, close } = await postgresFixture();
  try {
    await db.query(`INSERT INTO planning.planning_lines(line_id,record_id,product_line_id,name,status,position)
      VALUES ('U','R','L1','单元','active',1)`);
    await db.query(`INSERT INTO planning.plan_catalog_versions(line_id,product_line,baseline,ops)
      SELECT 'U','L1',jsonb_build_object('families','[{"code":"F","name":"类"}]'::jsonb,'series','[]'::jsonb,
        'products',(SELECT jsonb_agg(jsonb_build_object('id','P'||i,'family','F',
          'name', CASE WHEN i = 1 THEN '新增产品首个' ELSE '新增产品' END) ORDER BY i) FROM generate_series(1,12)i)),
        (SELECT jsonb_agg(jsonb_build_object('op','add','id','A'||i,'family','F',
          'name','新增产品首个批量'||i,'note',repeat('x',1024)) ORDER BY i) FROM generate_series(1,5000)i)`);

    for (const [pattern, limit, expected] of [
      ['%新增产品%', 1, ['P1']],
      ['%新增产品%', 12, Array.from({ length: 12 }, (_, i) => 'P' + (i + 1))],
      ['%新增产品首个%', 3, ['P1', 'A1', 'A2']],
    ] as const) {
      const calls: { sql: string; bind?: unknown[] }[] = [];
      const query: Query = async <T extends Row>(sql: string, bind?: unknown[]) => {
        calls.push({ sql, bind });
        const rows = await db.query<T>(sql, bind);
        expect(rows).toHaveLength(limit);
        expect(Buffer.byteLength(JSON.stringify(rows))).toBeLessThan(limit * 128);
        expect(Buffer.byteLength(JSON.stringify(bind))).toBeLessThan(256);
        return rows;
      };
      const results = await searchCatalog(query, pattern, limit);
      expect(results.map(({ id }) => id)).toEqual(expected);
      expect(calls).toHaveLength(1);
      if (process.env.PLANNING_CI_POSTGRES_PORT) {
        const [{ sql, bind }] = calls;
        const plan = await db.query<{ 'QUERY PLAN': string }>('EXPLAIN (ANALYZE, TIMING OFF, COSTS OFF) ' + sql, bind);
        const scan = plan.find((row) => row['QUERY PLAN'].includes('Function Scan on jsonb_to_recordset catalog_ops'));
        expect(scan?.['QUERY PLAN']).toContain(limit === 3 ? 'actual rows=5000 loops=1' : 'never executed');
      }
    }
  } finally { await close(); }
}, 30_000);

it('matches the shell contact rules without hiding ordinary model numbers', async () => {
  const values = [
    'P1-100-200-1001', '联系人123.456.7890', '(123) 456 7890', '+86 123-456-7890', '+1' + '5'.repeat(10),
    'sales+model@example.org', '销售@example.org', 'P1100-200-1001', 'P1-100-200-1001X', '123456789012', 'A+1', 'P1-999',
  ];
  const rows = await fixture.db.query<{ value: string; rejected: boolean }>(
    'SELECT value, value ~ ANY($2::text[]) AS rejected FROM unnest($1::text[]) AS value', [values, searchContactPatterns]);
  expect(rows.map(({ rejected }) => rejected)).toEqual(values.map(hasContactData));
});

it('skips 64 rejected additions in one catalog query when only one model slot remains', async () => {
  const { db, close } = await postgresFixture();
  try {
    await db.query(`INSERT INTO planning.planning_lines(line_id,record_id,product_line_id,name,status,position)
      VALUES ('U','R','L1','单元','active',1)`);
    await db.query(`INSERT INTO planning.plan_catalog_versions(line_id,product_line,baseline,ops)
      SELECT 'U','L1',jsonb_build_object('families','[{"code":"F","name":"类"}]'::jsonb,'series','[]'::jsonb,
        'products',(SELECT jsonb_agg(jsonb_build_object('id','P'||i,'family','F','name','新增产品'||i)
          ORDER BY i) FROM generate_series(1,11)i)),
        (SELECT jsonb_agg(jsonb_build_object('op','add','id','A'||i,'family','F','name','新增产品批量'||i,
          'code',CASE WHEN i <= 64 THEN 'P1-100-200-'||(1000+i) ELSE 'P1-'||i END,
          'note',repeat('x',1024)) ORDER BY i) FROM generate_series(1,5000)i)`);

    const { search, stats } = measuredSearch(db);
    const start = performance.now();
    const hits = await search('新增产品');
    const elapsed = performance.now() - start;
    expect(hits.map(({ id }) => id)).toEqual([
      ...Array.from({ length: 11 }, (_, i) => 'model:L1:P' + (i + 1)), 'model:L1:A65',
    ]);
    // Units, RD availability, archived catalog, SAP probe, architecture fallback and chapters.
    expect(stats()).toEqual({ calls: 6, catalogCalls: 1, peak: 1 });
    if (process.env.PLANNING_CI_POSTGRES_PORT) expect(elapsed).toBeLessThan(200);
  } finally { await close(); }
}, 30_000);
