import { afterEach, beforeEach, expect, it } from 'vitest';
import { reviewPathColumns } from '../src/shared/legacy/planning-section-rows';
import type { Chapter, Table } from '../src/shared/panels';
import type { AnnualOperation, AnnualSnapshot, AnnualTransitionResult } from '../src/shared/annual-review';
import { unavailableReferences } from '../src/server/ontology';
import { pendingPlanning } from '../src/server/workbench/adapters';
import { createWorkbenchActions, type WorkbenchAction } from '../src/server/workbench/routes';
import { postgresFixture } from './postgres-fixture';

let fixture: Awaited<ReturnType<typeof postgresFixture>>;
let actions: ReturnType<typeof createWorkbenchActions>;
const roles: Record<number, string> = { 1: 'planning_editor', 2: 'planning_approver', 3: 'planning_reader', 4: 'planning_editor' };

beforeEach(async () => {
  fixture = await postgresFixture();
  const { db } = fixture;
  await fixture.pg.exec(`
    INSERT INTO planning.planning_lines(line_id, record_id, product_line_id, name, status, position, mcp_plan)
      VALUES ('P1','PLAN-2027-P1','L1','甲线','active',1,
        '{"growth_paths":[{"id":"P1","name":"新产品","revenue_role":"产品与服务","state":"承诺",
          "target_markets":["M1"],"target_customers":["客户"],"products":["产品"],"technologies":[{"id":"T1"}],
          "y1_revenue":{"base":120,"unit":"万元"},"y1_margin":24}]}');
    INSERT INTO planning.plan_line_owners (product_line_id,union_id) VALUES ('L1','owner');
    INSERT INTO planning.plan_sections
      (scope,section_number,title,kind,stage,group_name,position,tables,guidance_markdown,status,source_type,source_path,source_hash)
      VALUES ('product_line','3.1','三年目标','table','draft','目标',1,
        '[{"key":"3.1-table-1","columns":["指标","基准年","2027","增长率","2028","增长率","2029"],
          "templateRows":[["达标","","","","","",""],["挑战","","","","","",""]]}]',
        '', '待填','fixture','fixture','fixture'),
      ('product_line','3.3','增量路径','table','draft','路径',2,
        '[{"key":"3.3-table-1","columns":["指标"],"templateRows":[["收入"]]},
          {"key":"3.3-table-2","columns":["编号","来源","关联对象","路径","收入","毛利","假设","控制点"],"templateRows":[]}]',
        '', '待填','fixture','fixture','fixture'),
      ('product_line','3.4','市场分析','table','draft','市场',3,
        '[{"key":"3.4-table-1","columns":["范围","细分市场","市场容量","增长","竞争","定位","预计份额","预计毛利率","预计毛利"],
          "templateRows":[]}]',
        '', '待填','fixture','fixture','fixture'),
      ('product_line','3.15','节点预测','table','draft','预测',2,
        '[{"key":"3.15-table-1","columns":["指标"],"templateRows":[["分类"]]},
          {"key":"3.15-table-2","columns":["年","来源","存量","机会额","加权","预测收入合计"],
            "templateRows":[["2027","","","","",""],["合计","","","","",""]]}]',
        '', '待填','fixture','fixture','fixture'),
      ('product_line','5.6','预算','table','draft','预算',3,
        '[{"key":"5.6-table-1","columns":["名称","金额"],"templateRows":[["费用",""]]}]',
        '', '待填','fixture','fixture','fixture');
    INSERT INTO planning.plan_table_contents(line_id, scope, section_number, table_index, revision, rows) VALUES
      ('P1','product_line','3.1',0,1,'[{"key":"t0","cells":{"2":{"v":"100","src":"owner"}}},{"key":"t1","cells":{"2":{"v":"110","src":"owner"}}}]'),
      ('P1','product_line','3.15',1,1,'[{"key":"t1","cells":{"5":{"v":"90","src":"owner"}}}]');
    INSERT INTO planning.plan_assets (kind, legacy_key, title, markdown, unit_id)
      VALUES ('document', 'line-note', '年度指引', '评审时的正文', 'P1');
  `);

  // The NocoBase 2.2.57 model sync removes defaults for physical fields without model defaults.
  await fixture.pg.exec(`
    ALTER TABLE planning.plan_working_versions ALTER COLUMN created_at DROP DEFAULT;
    ALTER TABLE planning.plan_line_owner_audit ALTER COLUMN created_at DROP DEFAULT;
    ALTER TABLE planning.plan_table_contents ALTER COLUMN updated_at DROP DEFAULT;
    ALTER TABLE planning.plan_table_content_audit ALTER COLUMN created_at DROP DEFAULT;
  `);

  actions = createWorkbenchActions(db, unavailableReferences, async (id) => [roles[Number(id)]]);
});
afterEach(async () => { await fixture?.close(); });

async function call<T>(name: keyof typeof actions, id: number, values: object = {}, method = 'GET') {
  const ctx: Parameters<WorkbenchAction>[0] = {
    state: { currentUser: { id, nickname: '操作人' + id, unionId: id === 1 ? 'owner' : 'user-' + id }, currentRole: roles[id] },
    request: { method }, body: null, query: values, action: { params: { values } }, set() {},
    throw(status, message): never { throw Object.assign(new Error(message), { status }); },
  };
  await actions[name](ctx, async () => {});
  return (ctx.body as { data: T }).data;
}

const transition = (id: number, operation: AnnualOperation, revision: number, reason?: string) =>
  call<AnnualTransitionResult>('annualTransition', id, { line: 'P1', operation, revision, reason }, 'POST');
const count = async () => (await pendingPlanning(fixture.db.query)).items.find(({ id }) => id === 'draft-review')?.count ?? 0;
const publication = (id: string) => call<AnnualSnapshot>('annualRelease', 3, { line: 'P1', id });

async function reconcileTarget() {
  await fixture.db.query("UPDATE planning.plan_table_contents SET rows = jsonb_set(rows,'{0,cells,5,v}','\"100\"') WHERE section_number = '3.15'");
}

async function addRow(section: string, table: number, values: Record<string, string>) {
  const current = (await call<Chapter>('chapter', 1, { line: 'P1', section })).tables[table];
  const added = await call<Table>('saveTable', 1, { line: 'P1', section, table, revision: current.revision,
    edit: { operation: 'add_row' },
  }, 'POST');
  const row = added.rows.find((item) => !current.rows.some(({ key }) => key === item.key))!.key;
  const cells = Object.entries(values).map(([label, value]) => ({ row, col: added.columns.indexOf(label), value }));
  await call('saveTable', 1, { line: 'P1', section, table, revision: added.revision,
    edit: { operation: 'set_cells', cells },
  }, 'POST');
}

it('validates current targets, reviews, freezes, reopens and preserves publication history', async () => {
  const { db } = fixture;
  expect(await call('annualState', 1, { line: 'L1' })).toMatchObject({ status: 'draft', revision: 0, canSubmit: true });
  expect(await count()).toBe(0);
  await expect(transition(4, 'submit', 0)).rejects.toMatchObject({ status: 403 });
  await expect(transition(2, 'submit', 0)).rejects.toMatchObject({ status: 403 });
  await expect(call('annualTransition', 1, { line: 'P1', operation: 'submit', revision: 0 }, 'GET')).rejects.toMatchObject({ status: 405 });
  const blocked = await transition(1, 'submit', 0);
  expect(blocked).toMatchObject({ applied: false, summary: { blockers: [expect.objectContaining({ code: 'TARGET_RECONCILIATION' })],
    differences: [expect.objectContaining({ target: 100, total: 90, difference: -10 })] } });
  if (blocked.applied) throw new Error('unbalanced draft passed');
  expect(blocked.summary.checks.map(({ id }) => id)).toEqual(['C1', 'C2', 'C3', 'C4', 'C5', 'C6']);
  await reconcileTarget();
  await db.query("UPDATE planning.planning_lines SET mcp_plan = jsonb_set(mcp_plan,'{growth_paths,0,technologies}','[]')");
  expect(await transition(1, 'submit', 0)).toMatchObject({ applied: false, summary: { blockers: [expect.objectContaining({ code: 'C1' })] } });
  const path = (await call<Chapter>('chapter', 1, { line: 'P1', section: '3.3' })).tables[1];
  const column = path.columns.indexOf(reviewPathColumns.technologies);
  expect(column).toBeGreaterThan(7);
  const correction = await call('saveTable', 1, { line: 'P1', section: '3.3', table: 1, revision: path.revision,
    edit: { operation: 'set_cells', cells: [{ row: path.rows[0].key, col: column, value: 'T1' }] },
  }, 'POST');
  expect(correction).toMatchObject({ revision: 1 });
  expect(await call('annualPreflight', 1, { line: 'P1' })).toMatchObject({ revision: 0, summary: { blockers: [] } });
  expect(await count()).toBe(0);
  expect(await db.query('SELECT count(*)::int AS count FROM planning.plan_line_owner_audit')).toEqual([{ count: 0 }]);

  expect(await transition(1, 'submit', 0)).toMatchObject({ applied: true, state: { status: 'in_review', revision: 1 } });
  expect(await count()).toBe(1);
  await expect(transition(1, 'approve', 1)).rejects.toMatchObject({ status: 403 });
  await expect(transition(2, 'return', 1, '  ')).rejects.toMatchObject({ status: 400 });
  expect(await transition(2, 'return', 1, '补充预算说明')).toMatchObject({ applied: true, state: { status: 'draft', revision: 2, reason: '补充预算说明' } });
  expect(await count()).toBe(0);
  const edit = (revision: number, value: string) => call('saveTable', 1, { line: 'P1', section: '5.6', table: 0,
    revision, edit: { operation: 'set_cells', cells: [{ row: 't0', col: 1, value }] } }, 'POST');
  expect(await edit(0, '15')).toMatchObject({ revision: 1 });
  expect(await transition(1, 'submit', 2)).toMatchObject({ applied: true, state: { status: 'in_review', revision: 3 } });
  await expect(edit(1, '16')).rejects.toMatchObject({ status: 409 });
  await expect(transition(2, 'approve', 1)).rejects.toMatchObject({ status: 409 });
  expect(await count()).toBe(1);

  await db.query("UPDATE planning.plan_assets SET markdown = '评审后的源数据变更' WHERE legacy_key = 'line-note'");
  const locked = await transition(2, 'approve', 3);
  expect(locked).toMatchObject({ applied: true, state: { status: 'locked', version: 1, revision: 4, canReopen: true } });
  if (!locked.applied || !locked.state.snapshotId) throw new Error('snapshot was not published');
  const id = locked.state.snapshotId;
  expect(await count()).toBe(0);
  expect(await call('chapter', 1, { line: 'P1', section: '5.6' })).toMatchObject({ tables: [{ editable: false, revision: 1 }] });
  await expect(edit(1, '16')).rejects.toMatchObject({ status: 409 });
  await expect(call('saveBudgetVersion', 1, { line: 'P1', phase: 'budget' }, 'POST')).rejects.toMatchObject({ status: 409 });
  const first = await publication(id);
  expect(first).toMatchObject({ version: 1, sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
    content: { documents: [{ markdown: '评审时的正文' }], tables: expect.arrayContaining([expect.objectContaining({ section_number: '5.6' })]) } });
  for (const sql of [
    "UPDATE planning.plan_working_versions SET body = '{}' WHERE kind = 'snapshot' AND stage = 'planning-annual'",
    "DELETE FROM planning.plan_working_versions WHERE kind = 'snapshot' AND stage = 'planning-annual'",
    "DELETE FROM planning.plan_line_owner_audit WHERE operation = 'annual_approve'",
  ]) await expect(db.query(sql)).rejects.toMatchObject({ code: '55000' });

  await expect(transition(1, 'reopen', 4, '预算变化')).rejects.toMatchObject({ status: 403 });
  await expect(transition(2, 'reopen', 4)).rejects.toMatchObject({ status: 400 });
  expect(await transition(2, 'reopen', 4, '预算变化')).toMatchObject({ applied: true, state: { status: 'draft', revision: 5, version: 1 } });
  expect(await edit(1, '16')).toMatchObject({ revision: 2 });
  expect(await transition(1, 'submit', 5)).toMatchObject({ applied: true, state: { revision: 6 } });
  expect(await transition(2, 'approve', 6)).toMatchObject({ applied: true, state: { version: 2 } });
  expect(await publication(id)).toEqual(first);
  expect(await call('annualReleases', 3, { line: 'P1' })).toMatchObject([{ version: 2 }, { version: 1 }]);
  expect(await db.query(`SELECT operation, revision::int, before_value->>'status' AS previous,
      after_value->>'status' AS current, after_value->>'reason' AS reason, after_value->>'actorId' AS actor
      FROM planning.plan_line_owner_audit ORDER BY revision`)).toEqual([
    { operation: 'annual_submit', revision: 1, previous: 'draft', current: 'in_review', reason: null, actor: '1' },
    { operation: 'annual_return', revision: 2, previous: 'in_review', current: 'draft', reason: '补充预算说明', actor: '2' },
    { operation: 'annual_submit', revision: 3, previous: 'draft', current: 'in_review', reason: null, actor: '1' },
    { operation: 'annual_approve', revision: 4, previous: 'in_review', current: 'locked', reason: null, actor: '2' },
    { operation: 'annual_reopen', revision: 5, previous: 'locked', current: 'draft', reason: '预算变化', actor: '2' },
    { operation: 'annual_submit', revision: 6, previous: 'draft', current: 'in_review', reason: null, actor: '1' },
    { operation: 'annual_approve', revision: 7, previous: 'in_review', current: 'locked', reason: null, actor: '2' },
  ]);
}, 30_000);

it('blocks a new path with an unsupported ordinary revenue amount and missing gross profit', async () => {
  await reconcileTarget();
  await addRow('3.3', 1, {
    编号: 'PATH-02', 路径: '外币路径', 收入: '100 USD',
    [reviewPathColumns.market]: 'M2', [reviewPathColumns.customers]: '客户',
    [reviewPathColumns.products]: '产品', [reviewPathColumns.technologies]: 'T2',
    [reviewPathColumns.state]: '探索', [reviewPathColumns.role]: '产品与服务',
  });
  const blocker = { code: 'C3', items: expect.arrayContaining([
    { name: '外币路径', detail: '收入金额或单位无效' },
    { name: '外币路径', detail: '已填收入，缺少有效毛利' },
  ]) };
  await expect(call('annualPreflight', 1, { line: 'P1' })).resolves.toMatchObject({
    summary: { blockers: [expect.objectContaining(blocker)] },
  });
  await expect(transition(1, 'submit', 0)).resolves.toMatchObject({
    applied: false, summary: { blockers: [expect.objectContaining(blocker)] },
  });
  await expect(call('annualState', 1, { line: 'P1' })).resolves.toMatchObject({ status: 'draft', revision: 0 });
});

it('checks every populated market formula row even when another row is correct', async () => {
  await reconcileTarget();
  await addRow('3.4', 0, { 细分市场: '未填公式' });
  await addRow('3.4', 0, { 细分市场: '完整市场', 市场容量: '100 万元', 预计份额: '10%', 预计毛利率: '20%', 预计毛利: '2' });
  await addRow('3.4', 0, { 细分市场: '错误市场', 市场容量: '100 万元', 预计份额: '不明', 预计毛利率: '错误' });
  const blocker = { code: 'C4', items: [{ name: '错误市场', detail: expect.any(String) }] };
  await expect(call('annualPreflight', 1, { line: 'P1' })).resolves.toMatchObject({
    summary: {
      blockers: [expect.objectContaining(blocker)],
      checks: expect.arrayContaining([expect.objectContaining({ id: 'C4', result: '未通过', summary: expect.stringContaining('已核算 1 行') })]),
    },
  });
  await expect(transition(1, 'submit', 0)).resolves.toMatchObject({
    applied: false, summary: { blockers: [expect.objectContaining(blocker)] },
  });
  await expect(transition(2, 'approve', 0)).rejects.toMatchObject({ status: 409 });
});

it('keeps the pending review count equal to the active annual queue', async () => {
  async function expectQueue(entries: { line: string; name: string }[]) {
    await expect(call('annualQueue', 2)).resolves.toEqual(entries);
    await expect(count()).resolves.toBe(entries.length);
  }
  await fixture.db.query(`INSERT INTO planning.plan_working_versions (kind, legacy_id, product_line_id, status, body, created_at)
    VALUES ('draft',1,'ORPHAN','submitted','{}',now())`);
  await expectQueue([]);

  await fixture.pg.exec(`
    INSERT INTO planning.planning_lines (line_id, record_id, product_line_id, name, status, position, is_active)
      VALUES ('INACTIVE','PLAN-INACTIVE','L2','停用线','active',2,false),
        ('ARCHIVED','PLAN-ARCHIVED','L3','归档线','archived',3,true);
    INSERT INTO planning.plan_working_versions (kind, legacy_id, record_id, product_line_id, stage, status, body, created_at)
      VALUES ('draft',2,NULL,'L1',NULL,'submitted','{}',now()),
        ('draft',3,'PLAN-INACTIVE','L2','planning-annual','in_review','{}',now()),
        ('draft',4,'PLAN-ARCHIVED','L3','planning-annual','in_review','{}',now());
  `);
  await expectQueue([]);
  await reconcileTarget();
  await expect(transition(1, 'submit', 0)).resolves.toMatchObject({ applied: true });
  await expectQueue([{ line: 'P1', name: '甲线' }]);
  await expect(transition(2, 'return', 1, '补充说明')).resolves.toMatchObject({ applied: true });
  await expectQueue([]);
});
