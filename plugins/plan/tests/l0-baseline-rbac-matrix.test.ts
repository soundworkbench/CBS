import { expect, it } from 'vitest';
import { pendingPlanning } from '../src/server/workbench/adapters';
import { address, cells, planningFixture, type User } from './beijing-clock-fixture';

const unit = { line: 'P1' };
const forbidden = { status: 403 };
const mcpForbidden = { ...forbidden, code: 'FORBIDDEN' };
const plan = { line_id: 'P1' };
const readCells = { ...plan, section: '5.6' };
const exportUnit = { ...unit, mode: 'unit' };

it('L2-02A–D shares one line, review queue and database across HTTP, MCP and actor pending counts', async () => {
  const { db, pg, http, mcp, save, write, roles, transition } = await planningFixture();
  await pg.exec(`
    INSERT INTO planning.planning_lines(line_id,record_id,product_line_id,name,status,position,mcp_plan)
      VALUES ('P2','PLAN-2027-P2','L2','乙线','active',2,'{}');
    INSERT INTO planning.plan_line_owners(product_line_id,union_id) VALUES ('L1','reader'),('L1','approver');
    INSERT INTO planning.plan_section_statuses(product_line_id,scope,section_number,status)
      VALUES ('L1','product_line','5.1','待确认');
  `);
  const pending = (user: User) => pendingPlanning(db.query, { userId: user, roles: [roles[user]] });
  const draft = await mcp('plan_get_plan', 'owner', plan);
  const submitDraft = (user: User) => mcp('plan_submit_draft', user, { ...plan, draft });
  const review = { id: 'draft-review', count: 1 };
  const confirm = { id: 'section-confirmation', count: 1 };

  // L2-02A and C. Even an ownership mapping cannot add write access to either role.
  for (const user of ['reader', 'approver'] as const) {
    expect(await http('chapter', user, address)).toMatchObject({ tables: [{ editable: false }] });
    expect(await http('annualExport', user, exportUnit)).toMatchObject({ name: expect.stringMatching(/\.xlsx$/) });
    expect(await mcp('plan_get_cells', user, readCells)).toMatchObject({ tables: [{ editable: false }] });
    await expect(save(user, 0, '31')).rejects.toMatchObject(forbidden);
    await expect(http('confirmChapter', user, { ...address, revisions: [0] })).rejects.toMatchObject(forbidden);
    await expect(http('saveBudgetVersion', user, { ...unit, phase: 'budget' })).rejects.toMatchObject(forbidden);
    await expect(http('annualExport', user, { ...address, table: 0, mode: 'template' })).rejects.toMatchObject(forbidden);
    await expect(transition(user, 'submit', 0)).rejects.toMatchObject(forbidden);
    await expect(write(user, 0)).rejects.toMatchObject(mcpForbidden);
    await expect(submitDraft(user)).rejects.toMatchObject(mcpForbidden);
  }

  // L2-02B. The provider grant applies only to the shared section.
  expect(await save('owner', 0, '18')).toMatchObject({ revision: 1 });
  expect(await write('owner', 1)).toMatchObject({ revision: 2 });
  expect((await http('chapter', 'reader', address)).tables[0].rows[0].cells[1]).toBe('28');
  expect(await submitDraft('owner')).toMatchObject({ draft_id: expect.any(String) });
  expect(await http('saveBudgetVersion', 'owner', { ...unit, phase: 'budget' })).toMatchObject({ phase: 'budget' });
  expect(await save('helper', 0, '19', '5.1')).toMatchObject({ revision: 1 });
  expect(await write('helper', 1, '5.1')).toMatchObject({ revision: 2 });
  await expect(save('helper', 2, '21')).rejects.toMatchObject(forbidden);
  await expect(write('helper', 2)).rejects.toMatchObject(mcpForbidden);
  await expect(submitDraft('helper')).rejects.toMatchObject(mcpForbidden);
  await expect(transition('helper', 'submit', 0)).rejects.toMatchObject(forbidden);
  await expect(save('owner', 0, '20', '5.6', 'P2')).rejects.toMatchObject(forbidden);
  await expect(write('owner', 0, '5.6', 'P2')).rejects.toMatchObject(mcpForbidden);
  await expect(transition('owner', 'submit', 0, 'P2')).rejects.toMatchObject(forbidden);
  expect((await http('chapter', 'owner', { ...address, line: 'P2' })).tables[0]).toMatchObject({ revision: 0, editable: false });

  expect(await transition('owner', 'submit', 0)).toMatchObject({ state: { status: 'in_review' } });
  expect(await http('annualQueue', 'approver')).toEqual([{ line: 'P1', name: '甲线' }]);
  expect(await pending('reader')).toEqual({ count: 0, items: [] });
  expect(await pending('owner')).toMatchObject({ count: 1, items: [confirm] });
  expect(await pending('approver')).toMatchObject({ count: 1, items: [{ ...review, actionableByUserId: 'approver' }] });
  for (const user of ['reader', 'owner', 'helper'] as const) {
    for (const operation of ['approve', 'return'] as const) {
      await expect(transition(user, operation, 1)).rejects.toMatchObject(forbidden);
    }
  }
  expect(await transition('approver', 'return', 1)).toMatchObject({ state: { status: 'draft', revision: 2 } });
  expect(await pending('approver')).toEqual({ count: 0, items: [] });
  expect(await transition('owner', 'submit', 2)).toMatchObject({ applied: true });
  expect(await transition('approver', 'approve', 3)).toMatchObject({ state: { status: 'locked', canReopen: true } });
  expect(await http('annualQueue', 'approver')).toEqual([]);
  for (const user of ['reader', 'owner'] as const) await expect(transition(user, 'reopen', 4)).rejects.toMatchObject(forbidden);
  expect(await transition('approver', 'reopen', 4)).toMatchObject({ state: { status: 'draft' } });

  // L2-02D. Neither administrator has a line assignment.
  let revision = 5;
  let tableRevision = 2;
  for (const user of ['admin', 'root'] as const) {
    expect(await save(user, tableRevision, '30')).toMatchObject({ revision: tableRevision + 1 });
    expect(await write(user, tableRevision + 1)).toMatchObject({ revision: tableRevision + 2 });
    tableRevision += 2;
    expect(await submitDraft(user)).toMatchObject({ draft_id: expect.any(String) });
    expect(await http('annualExport', user, exportUnit)).toHaveProperty('base64');
    expect(await http('saveBudgetVersion', user, { ...unit, phase: 'final' })).toMatchObject({ phase: 'final' });
    expect(await transition(user, 'submit', revision++)).toMatchObject({ applied: true });
    expect(await pending(user)).toMatchObject({ count: 2, items: [review, confirm] });
    expect(await transition(user, 'return', revision++)).toMatchObject({ state: { status: 'draft' } });
    expect(await transition(user, 'submit', revision++)).toMatchObject({ applied: true });
    expect(await transition(user, 'approve', revision++)).toMatchObject({ state: { status: 'locked' } });
    expect(await transition(user, 'reopen', revision++)).toMatchObject({ state: { status: 'draft' } });
  }
  for (const user of ['member', null] as const) {
    const denied = { status: user ? 403 : 401 };
    for (const [action, input] of [
      ['units', {}], ['chapter', address], ['annualExport', exportUnit], ['annualQueue', {}],
      ['saveTable', { ...address, table: 0, revision: tableRevision, edit: cells('88') }],
      ['saveBudgetVersion', { ...unit, phase: 'budget' }], ['confirmChapter', { ...address, revisions: [tableRevision] }],
      ['annualTransition', { ...unit, operation: 'submit', revision }],
      ['annualTransition', { ...unit, operation: 'approve', revision }],
    ] as const) await expect(http(action, user, input)).rejects.toMatchObject(denied);
  }
  await expect(mcp('plan_get_cells', 'member', readCells)).rejects.toMatchObject(mcpForbidden);
  await expect(write('member', tableRevision)).rejects.toMatchObject(mcpForbidden);
  await expect(submitDraft('member')).rejects.toMatchObject(mcpForbidden);
  expect(await pending('member')).toEqual({ count: 0, items: [] });
});

it('L0-A05 resolves market detail and applies export and read overrides to subsequent requests', async () => {
  const { http, db, pg } = await planningFixture();
  await pg.exec(`
    INSERT INTO planning.plan_assets(kind,legacy_key,title,projection) VALUES
      ('compatibility','market-cells-1','一级','{"rows":[{"cell_key":"M1"}],"details":{"M1":{"competitors":["甲"]}}}'),
      ('compatibility','market-cells-2','二级','{"rows":[{"cell_key":"M2","parent_cell_key":"M1"}],
        "details":{"M2":{"competitors":["乙"]}}}');
    CREATE TABLE wb_platform_configs(namespace text,module text,payload jsonb);
    INSERT INTO wb_platform_configs VALUES ('platform','rbac_policies','{"rules":[]}');
  `);
  const setPolicy = (action: string) => db.query(`UPDATE wb_platform_configs SET payload=$1::jsonb
    WHERE namespace='platform' AND module='rbac_policies'`, [JSON.stringify({
    rules: [{ domain: 'planning', action, allowedRoles: ['planning_admin'] }],
  })]);
  const child = { level: '2', cell: 'M2' };
  expect(await http('marketDetail', 'reader', { level: 1, cell: 'M1' })).toEqual({ cell_key: 'M1', competitors: ['甲'] });
  expect(await http('marketDetail', 'reader', child)).toEqual({
    cell_key: 'M2', parent_cell_key: 'M1', competitors: ['乙'], parentCompetitors: ['甲'],
  });
  await expect(http('marketDetail', 'reader', { level: 2, cell: 'missing' })).rejects.toMatchObject({ status: 404 });
  await expect(http('marketDetail', 'reader', { level: 3, cell: 'M1' })).rejects.toMatchObject({ status: 400 });

  const reads = [
    ['marketCells', { level: 1 }, { rows: [{ cell_key: 'M1' }] }],
    ['marketDetail', child, { parentCompetitors: ['甲'] }],
    ['targets', unit, { years: [2027, 2028, 2029] }],
    ['growth', unit, { reconciliation: [{ line: 'P1', difference: 0 }] }],
    ['search', { q: '甲线', limit: 1 }, [{ id: 'unit:P1' }]],
  ] as const;
  const exports = [
    ['annualExport', exportUnit, { name: expect.stringMatching(/\.xlsx$/) }],
    ['aiPackage', unit, { unit: { id: 'P1' } }],
  ] as const;
  for (const [action, input, result] of [...reads, ...exports]) {
    expect(await http(action, 'reader', input)).toMatchObject(result);
  }
  await setPolicy('export');
  for (const [action, input, result] of exports) {
    await expect(http(action, 'reader', input)).rejects.toMatchObject(forbidden);
    expect(await http(action, 'admin', input)).toMatchObject(result);
  }
  for (const [action, input, result] of reads) expect(await http(action, 'reader', input)).toMatchObject(result);
  await setPolicy('read');
  for (const [action, input, result] of [...reads, ...exports]) {
    await expect(http(action, 'reader', input)).rejects.toMatchObject(forbidden);
    expect(await http(action, 'admin', input)).toMatchObject(result);
  }
});
