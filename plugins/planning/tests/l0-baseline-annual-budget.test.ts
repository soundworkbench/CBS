import { strFromU8, unzipSync } from 'fflate';
import { expect, it } from 'vitest';
import type { AnnualExportFile } from '../src/shared/panels';
import { address, planningFixture } from './beijing-clock-fixture';

const unit = { line: 'P1' };
const template = { ...address, mode: 'template', table: 0 };
const frozen = { status: 409, message: expect.stringContaining('评审或锁定') };
const scopes = [
  ['CO', 'company', '4.3'], ['ES', 'sales', '4.5'], ['RD', 'research', '4.1'], ['FN', 'function', '4.1'],
] as const;

async function multiScopeFixture() {
  const fixture = await planningFixture();
  for (const [line, scope, section] of scopes) {
    await fixture.db.query(`INSERT INTO planning.planning_lines(line_id,record_id,name,status,position,mcp_plan)
      VALUES ($1,'PLAN-2027-' || $1,$2,$2,2,'{}')`, [line, scope]);
    await fixture.db.query(`INSERT INTO planning.plan_sections
      (scope,section_number,title,kind,stage,group_name,position,tables,guidance_markdown,status,source_type,source_path,source_hash)
      SELECT $1,$2,title,kind,stage,group_name,position,tables,guidance_markdown,status,source_type,source_path,source_hash
      FROM planning.plan_sections WHERE scope='product_line' AND section_number='5.6'`, [scope, section]);
  }
  return fixture;
}

it('L0-A01 records frozen writes, independent MCP drafts and both releases after reopening', async () => {
  const { http, db, save, transition, write, mcp } = await planningFixture();
  await save('owner', 0, '15');
  const budget = await http('saveBudgetVersion', 'owner', { ...unit, phase: 'budget' });
  const readBudget = () => http('budgetVersion', 'reader', { ...unit, id: budget.id });
  const original = await readBudget();
  expect(original.chapters[0].tables[0].rows[0].cells[1]).toBe('15');

  for (const [operation, user, status, revision] of [
    ['submit', 'owner', 'in_review', 1], ['approve', 'approver', 'locked', 2],
  ] as const) {
    expect(await transition(user, operation, revision - 1)).toMatchObject({ applied: true, state: { status, revision } });
    await expect(save('owner', 1, '22')).rejects.toMatchObject(frozen);
    await expect(http('confirmChapter', 'owner', { ...address, revisions: [1] })).rejects.toMatchObject(frozen);
    await expect(http('saveBudgetVersion', 'owner', { ...unit, phase: 'final' })).rejects.toMatchObject(frozen);
    await expect(http('annualExport', 'owner', template)).rejects.toMatchObject(frozen);
    await expect(write('owner', 1)).rejects.toMatchObject({ ...frozen, code: 'CONFLICT' });

    const draft = await mcp('plan_get_plan', 'owner', { line_id: 'P1' });
    const submitted = await mcp('plan_submit_draft', 'owner', { line_id: 'P1', draft }) as { draft_id: string };
    expect(await db.query(`SELECT stage,status,record_id FROM planning.plan_working_versions
      WHERE kind='draft' AND legacy_id=$1`, [submitted.draft_id]))
      .toEqual([{ stage: null, status: '待处理', record_id: 'PLAN-2027-P1' }]);
    expect(await http('annualState', 'owner', unit)).toMatchObject({ status, revision });
    expect(await http('chapter', 'owner', address)).toMatchObject({ canConfirm: false, tables: [{ editable: false, revision: 1 }] });
  }
  const [first] = await http('annualReleases', 'reader', unit);
  expect(first).toMatchObject({ version: 1, sha256: expect.stringMatching(/^[a-f0-9]{64}$/) });
  const release = (id: string) => http('annualRelease', 'reader', { ...unit, id });
  const published = await release(first.id);
  expect(published.sha256).toBe(first.sha256);
  expect(await transition('approver', 'reopen', 2)).toMatchObject({ state: { revision: 3, status: 'draft' } });
  await save('owner', 1, '24');
  const next = await http('saveBudgetVersion', 'owner', { ...unit, phase: 'budget' });
  expect(next.id).not.toBe(budget.id);
  expect(await transition('owner', 'submit', 3)).toMatchObject({ applied: true });
  expect(await transition('approver', 'approve', 4)).toMatchObject({ state: { status: 'locked', version: 2 } });
  const releases = await http('annualReleases', 'reader', unit);
  expect(releases).toEqual([expect.objectContaining({ version: 2, sha256: expect.stringMatching(/^[a-f0-9]{64}$/) }), first]);
  expect(releases[0].sha256).not.toBe(first.sha256);
  expect(await release(first.id)).toEqual(published);
  const latest = await release(releases[0].id);
  expect(latest.content.chapters.find(c => c.number === '5.6')!.tables[0].rows[0].cells[1]).toBe('24');
  expect(await readBudget()).toEqual(original);
  expect((await http('budget', 'reader', unit)).versions).toEqual([next, budget]);
});

it('L0-A01 distinguishes missing content, high risk and other lines from unit reconciliation', async () => {
  const { http, db, pg, transition } = await multiScopeFixture();
  const preflight = async (line: string) => (await http('annualPreflight', 'admin', { line })).summary;
  await pg.exec(`
    UPDATE planning.planning_lines SET mcp_plan='{"risks":[{"name":"交期","impact":5,"likelihood":5}]}' WHERE line_id='RD';
    UPDATE planning.plan_table_contents SET rows='[{"key":"t1","cells":{"5":{"v":"90","src":"owner"}}}]'
      WHERE section_number='3.15';
  `);
  for (const [line, scope] of scopes) {
    const summary = await preflight(line);
    expect(summary.checks.map(c => c.result)).toEqual(Array(6).fill('不适用'));
    expect(summary.blockers.map(b => b.code)).toContain('ANNUAL_CONTENT_MISSING');
    expect(summary.redFlags).toContainEqual(expect.objectContaining({ code: 'CROSS_LINE_TARGET', message: expect.stringContaining('甲线') }));
    if (scope === 'company' || scope === 'sales') expect(summary.blockers.map(b => b.code)).toContain('TARGET_RECONCILIATION');
    expect(await transition('admin', 'submit', 0, line)).toMatchObject({ applied: false, summary });
  }
  await pg.exec(`
    INSERT INTO planning.plan_sections
      (scope,section_number,title,kind,stage,group_name,position,tables,guidance_markdown,status,source_type,source_path,source_hash)
      SELECT scope,'2.1','目标',kind,stage,group_name,1,tables,guidance_markdown,status,source_type,source_path,source_hash
      FROM planning.plan_sections WHERE scope IN ('company','sales');
    INSERT INTO planning.plan_table_contents(line_id,scope,section_number,table_index,revision,rows) VALUES
      ('CO','company','2.1',0,1,'[{"key":"t0","cells":{"2":{"v":"100","src":"owner"},
        "3":{"v":"110","src":"owner"},"4":{"v":"120","src":"owner"}}}]'),
      ('ES','sales','2.1',0,1,'[{"key":"t0","cells":{"2":{"v":"100","src":"owner"}}}]');
  `);
  for (const [line, scope, section] of scopes) {
    await db.query(`INSERT INTO planning.plan_table_contents(line_id,scope,section_number,table_index,revision,rows)
      VALUES ($1,$2,$3,0,1,'[{"key":"t0","cells":{"1":{"v":"35","src":"owner"}}}]')`, [line, scope, section]);
    const summary = await preflight(line);
    expect(summary.blockers).toEqual([]);
    if (line === 'RD') expect(summary.redFlags).toContainEqual(expect.objectContaining({ code: 'HIGH_RISK', message: expect.stringContaining('交期') }));
    expect(await transition('admin', 'submit', 0, line)).toMatchObject({ applied: true, state: { status: 'in_review' } });
    expect(await transition('approver', 'approve', 1, line)).toMatchObject({ applied: true, state: { status: 'locked' } });
  }
});

function sheets(file: AnnualExportFile) {
  expect(file.name).toMatch(/\.xlsx$/);
  const entries = unzipSync(Buffer.from(file.base64, 'base64'));
  return Object.entries(entries).filter(([path]) => path.startsWith('xl/worksheets/')).map(([, data]) => strFromU8(data));
}

it('L0-A02 records row deletion and recursively filters private fields from both audit images', async () => {
  const { http, db } = await planningFixture();
  const section = { ...unit, section: '2.4' };
  const edit = (revision: number, edit: object) => http('saveTable', 'owner', { ...section, table: 0, revision, edit });
  expect(await edit(0, { operation: 'add_row' })).toMatchObject({ rows: [{ key: 'n1', deletable: true }] });
  await edit(1, { operation: 'set_cells', cells: [{ row: 'n1', col: 1, value: '待核对' }] });
  await db.query(`UPDATE planning.plan_table_contents SET rows=jsonb_set(rows,'{0,cells,1,notes}',
    '[{"by":"internal","union_id":"internal","credential_id":"internal","label":"公开"}]')
    WHERE line_id='P1' AND section_number='2.4'`);
  expect(await edit(2, { operation: 'delete_row', row: 'n1' })).toMatchObject({ revision: 3, rows: [] });
  expect((await http('chapter', 'reader', section)).tables[0].rows).toEqual([]);
  const [audit] = await db.query(`SELECT before_value,after_value,union_id FROM planning.plan_table_content_audit
    WHERE line_id='P1' AND section_number='2.4' AND revision=3 AND operation='delete_row'`);
  expect(audit).toMatchObject({ union_id: 'owner', before_value: { n1: { cells: { 1: { v: '待核对' } } } },
    after_value: { n1: { deleted: true } } });
  expect(JSON.stringify(audit)).toContain('internal');
  const history = await http('annualHistory', 'reader', section);
  const deletion = history.items.find(row => row.operation === 'delete_row')!;
  const visible = { cells: { 1: { v: '待核对', notes: [{ label: '公开' }] } } };
  expect(deletion).toMatchObject({ kind: 'table', revision: '3', before: { n1: visible }, after: { n1: { ...visible, deleted: true } } });
  expect(JSON.stringify(history)).not.toMatch(/internal|"(by|union_id|credential_id)":/);
});

it('L0-A02 reads submitted and locked chapters and exports from the frozen copy', async () => {
  const { http, save, transition, db } = await planningFixture();
  await save('owner', 0, '31415');
  const [sheet] = sheets(await http('annualExport', 'owner', template));
  for (const marker of ['行标识', 'P1', '5.6', 't0', '31415']) expect(sheet).toContain(marker);
  expect(await transition('owner', 'submit', 0)).toMatchObject({ applied: true });
  await db.query(`UPDATE planning.plan_table_contents SET rows=jsonb_set(rows,'{0,cells,1,v}','"99999"')
    WHERE line_id='P1' AND section_number='5.6' RETURNING rows`).then(rows => expect(rows).toHaveLength(1));
  for (const status of ['in_review', 'locked']) {
    if (status === 'locked') expect(await transition('approver', 'approve', 1)).toMatchObject({ applied: true });
    expect((await http('annualState', 'reader', unit)).status).toBe(status);
    const chapter = await http('chapter', 'owner', address);
    expect(chapter.tables[0].rows[0].cells[1]).toBe('31415');
    expect(chapter.tables[0].editable).toBe(false);
    for (const input of [{ ...unit, mode: 'unit' }, { ...address, mode: 'table', table: 0 },
      { ...address, mode: 'chapter' }, { ...address, mode: 'markdown' }]) {
      const file = await http('annualExport', 'reader', input);
      const content = input.mode === 'markdown' ? Buffer.from(file.base64, 'base64').toString() : sheets(file).join('');
      expect(content).toContain('31415');
      expect(content).not.toContain('99999');
    }
  }
});

it('L0-A03 round trips all four budget phases in each scope and rejects invalid or missing templates', async () => {
  const { http, db } = await multiScopeFixture();
  const phases = ['estimate', 'budget', 'accounting', 'final'];
  for (const [line, scope, section] of [['P1', 'product_line', '5.6'], ...scopes]) {
    expect(await http('annualWorkspace', 'reader', { line })).toMatchObject({ unit: { id: line, scope } });
    const saved = [];
    for (const phase of phases) {
      const version = await http('saveBudgetVersion', 'admin', { line, phase });
      expect(version.phase).toBe(phase);
      saved.push(version);
      const snapshot = await http('budgetVersion', 'reader', { line, id: version.id });
      expect(snapshot).toMatchObject({ ...version, chapters: [{ number: section, tables: [{ editable: false, free: false }] }] });
    }
    expect((await http('budget', 'reader', { line })).versions).toEqual(saved.reverse());
  }
  await expect(http('saveBudgetVersion', 'admin', { ...unit, phase: 'invalid' })).rejects.toMatchObject({ status: 400 });
  await db.query("UPDATE planning.plan_sections SET tables='[]' WHERE scope='function' AND section_number='4.1'");
  await expect(http('saveBudgetVersion', 'admin', { line: 'FN', phase: 'budget' })).rejects.toMatchObject({ status: 404 });
});

it('L0-A03 isolates snapshots but includes in_review annual drafts in budget draftReviews', async () => {
  const { http, db, transition } = await planningFixture();
  const budget = await http('saveBudgetVersion', 'owner', { ...unit, phase: 'estimate' });
  await db.query(`INSERT INTO planning.plan_working_versions(kind,legacy_id,record_id,stage,status,body)
    VALUES ('draft',42,'PLAN-2027-P1',NULL,'submitted','{}')`);
  expect(await transition('owner', 'submit', 0)).toMatchObject({ applied: true });
  const reviewing = await http('budget', 'reader', unit);
  expect(reviewing.draftReviews.map(item => item.status).sort()).toEqual(['in_review', 'submitted']);
  expect(await http('annualDrafts', 'owner', unit)).toMatchObject({ total: 1, items: [{ id: '42' }] });
  expect(await transition('approver', 'approve', 1)).toMatchObject({ applied: true });
  const [annual] = await http('annualReleases', 'reader', unit);
  expect(await db.query(`SELECT kind,stage,legacy_id::text AS id FROM planning.plan_working_versions
    WHERE record_id='PLAN-2027-P1' ORDER BY kind,stage NULLS FIRST`)).toEqual([
    { kind: 'draft', stage: null, id: '42' },
    { kind: 'draft', stage: 'planning-annual', id: reviewing.draftReviews.find(d => d.status === 'in_review')!.id },
    { kind: 'snapshot', stage: 'planning-annual', id: annual.id },
    { kind: 'snapshot', stage: 'planning-budget:estimate', id: budget.id },
  ]);
  expect(await http('budget', 'reader', unit)).toMatchObject({ versions: [budget], draftReviews: [{ id: '42' }] });
  await expect(http('annualRelease', 'reader', { ...unit, id: budget.id })).rejects.toMatchObject({ status: 404 });
  await expect(http('budgetVersion', 'reader', { ...unit, id: annual.id })).rejects.toMatchObject({ status: 404 });
  for (const action of ['annualRelease', 'budgetVersion'] as const) {
    await expect(http(action, 'reader', { ...unit, id: '42' })).rejects.toMatchObject({ status: 404 });
  }
});
