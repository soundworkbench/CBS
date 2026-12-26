import { expect, it, vi } from 'vitest';
import { workingHoursBetween } from '../../workbench-shell/src/shared/platform-config';
import { createReadCache } from '../src/server/workbench/read-cache';
import { planningDestination, planningPath } from '../src/shared/workbench';
import {
  address, BEIJING_MONDAY_FIRST_SECOND, BEIJING_SUNDAY_LAST_SECOND, BEIJING_WORKDAY_MORNING,
  formatBeijing, planningFixture, withBeijingClock,
} from './beijing-clock-fixture';

it('L0-A04 preserves deep links, query parameters and fragments at the registered base path', () => {
  const routes = [
    ['', ''], ['/overview', ''], ['/annual', '/annual'], ['/annual/company', '/annual/CO'],
    ['/annual/company/3.1', '/annual/CO/3.1'], ['/annual/P1', '/annual/P1'],
    ['/products', '/products/architecture'], ['/products/tree', '/products/catalog'],
    ['/products/tree/L1', '/products/catalog/L1'], ['/products/cbb', '/products/catalog/cbb'],
    ['/products/cbb/part', '/products/catalog/cbb/part'], ['/targets', '/targets'],
    ['/tech-tree', '/tech-tree'], ['/markets', '/markets'], ['/budget', '/budget'],
  ];
  const legacy = ['', '/targets', '/products/architecture', '/products/architecture',
    ...[1, 2, 3, 4, 5].map(n => '/products/architecture/line' + n), '/products/catalog', '/tech-tree', ''];
  const query = '?line=P1&filter=a%20b';
  const hash = '#chapter-5.6';
  const check = (source: string, target: string) => {
    expect(planningDestination(source), source).toBe(planningPath + target);
    expect(planningDestination(source + '/', query, hash), source).toBe(planningPath + target + query + hash);
  };
  for (const [source, target] of routes) check(planningPath + source, target);
  legacy.forEach((target, index) => check('/legacy-' + (index + 1), target));
  check('/legacy-12/company', '/annual/CO');
  check('/legacy-12/P1', '/annual/P1');
  for (const [path, tab] of [['materials', 'materials'], ['my', 'my'], ['target-comparison', 'comparison']]) {
    expect(planningDestination(planningPath + '/annual/' + path, '?line=P1', hash))
      .toBe(planningPath + '?line=P1&tab=' + tab + hash);
  }
});

it('L0-A04 retains the read-only tree contract and the static version checks', async () => {
  const { http, db } = await planningFixture();
  for (const name of ['catalog', 'techTree'] as const) {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      await expect(http(name, 'root', { productLine: 'L1' }, method))
        .rejects.toMatchObject({ status: 409, message: 'MOVED_TO_PRODUCT_WORKBENCH_SSOT' });
    }
  }
  for (const statement of [
    "INSERT INTO planning.plan_architecture_versions(line_id,view,revision,ops) VALUES ('P1','line6',1,'[]')",
    "INSERT INTO planning.plan_catalog_versions(line_id,product_line,revision,ops) VALUES ('P1','L6',1,'[]')",
  ]) await expect(db.query(statement)).rejects.toMatchObject({ code: '23514' });
});

it('L0-A04 keeps frozen history readable after platform disablement and intact after deactivation or archival', async () => {
  const { db, pg, http, save, transition } = await planningFixture();
  const unit = { line: 'P1' };
  const architecture = { view: 'line1' };
  const catalog = { productLine: 'L1' };
  await pg.exec(`
    CREATE TABLE wb_platform_configs(namespace text,module text,payload jsonb);
    INSERT INTO planning.plan_architecture_versions(line_id,view,revision,baseline,ops)
      VALUES ('P1','line1',1,'[]','[]'), ('P1','line2',1,'[]','[]');
    INSERT INTO planning.plan_catalog_versions(line_id,product_line,revision,baseline,ops)
      VALUES ('P1','L1',1,'{"families":[],"series":[],"products":[]}','[]');
  `);
  expect(await http('architecture', 'reader', architecture)).toMatchObject({ revision: 1 });
  expect(await http('catalog', 'reader', catalog)).toMatchObject({ families: [] });
  expect(await http('companyArchitecture', 'reader')).toMatchObject([{ view: 'line1' }, { view: 'line2' }]);
  await save('owner', 0, '36');
  const budget = await http('saveBudgetVersion', 'owner', { ...unit, phase: 'final' });
  expect(await transition('owner', 'submit', 0)).toMatchObject({ applied: true });
  expect(await transition('approver', 'approve', 1)).toMatchObject({ state: { status: 'locked' } });
  const [release] = await http('annualReleases', 'reader', unit);
  const reads = [
    ['annualReleases', unit], ['annualRelease', { ...unit, id: release.id }],
    ['budgetVersion', { ...unit, id: budget.id }], ['chapter', address], ['annualHistory', address],
  ] as const;
  const history = () => Promise.all(reads.map(([name, values]) => http(name, 'reader', values)));
  const before = await history();
  expect(before).toMatchObject([[release], { sha256: release.sha256 }, { phase: 'final' },
    { canConfirm: false, tables: [{ editable: false }] }, { items: [{ operation: 'set_cells' }] }]);
  const snapshots = () => db.query(`SELECT * FROM planning.plan_working_versions
    WHERE kind='snapshot' AND record_id='PLAN-2027-P1' ORDER BY legacy_id`);
  const stored = await snapshots();
  expect(stored).toHaveLength(2);

  await db.query(`INSERT INTO wb_platform_configs VALUES ('platform','product_lines',$1::jsonb)`, [JSON.stringify({
    items: [{ code: 'L1', label: '甲线', enabled: false, order: 1 }, { code: 'L2', label: '乙线', enabled: true, order: 2 }],
  })]);
  await expect(http('architecture', 'reader', architecture)).rejects.toMatchObject({ status: 400 });
  await expect(http('catalog', 'reader', catalog)).rejects.toMatchObject({ status: 400 });
  expect(await http('companyArchitecture', 'reader')).toMatchObject([{ view: 'line2' }]);
  expect(await history()).toEqual(before);
  await expect(save('owner', 1, '72')).rejects.toMatchObject({ status: 409 });
  for (const [active, status] of [[false, 'active'], [true, 'archived']] as const) {
    await db.query("UPDATE planning.planning_lines SET is_active=$1,status=$2 WHERE line_id='P1'", [active, status]);
    for (const [name, values] of reads) await expect(http(name, 'reader', values)).rejects.toMatchObject({ status: 404 });
    expect(await snapshots()).toEqual(stored);
  }
});

it('records application timestamps at the Beijing workday morning while SQL owns the table audit clock', async () => {
  const { db, save, transition } = await planningFixture();
  await withBeijingClock(BEIJING_WORKDAY_MORNING, async () => {
    const instant = '2026-12-28T02:00:00.000Z';
    expect(formatBeijing(Date.now())).toBe('2026-12-28 10:00:00');
    await save('owner', 0, '45');
    expect(await transition('owner', 'submit', 0)).toMatchObject({ applied: true });
    expect(await transition('approver', 'approve', 1)).toMatchObject({ applied: true });
    expect(await db.query(`SELECT t.rows #>> '{0,cells,1,at}' AS written,
        a.after_value #>> '{t0,cells,1,at}' AS audited, t.updated_at=a.created_at AS same_transaction_time
      FROM planning.plan_table_contents t JOIN planning.plan_table_content_audit a
        USING(line_id,scope,section_number,table_index,revision) WHERE t.section_number='5.6'`))
      .toEqual([{ written: instant, audited: instant, same_transaction_time: true }]);
    const audits = await db.query<{ operation: string; at: Date }>(`SELECT operation,created_at AS at
      FROM planning.plan_line_owner_audit ORDER BY revision`);
    expect(audits.map(row => [row.operation, new Date(row.at).toISOString()]))
      .toEqual([['annual_submit', instant], ['annual_approve', instant]]);
  });
  expect(vi.isFakeTimers()).toBe(false);
});

it('counts one Monday working second across Beijing midnight and expires the read cache at 30 seconds', async () => {
  await withBeijingClock(BEIJING_SUNDAY_LAST_SECOND, async () => {
    const start = Date.now();
    expect(new Date().toISOString()).toBe('2026-12-27T15:59:59.000Z');
    expect(formatBeijing(start)).toBe('2026-12-27 23:59:59');
    const cache = createReadCache<number>();
    const load = vi.fn(async () => Date.now());
    const read = () => cache.read('P1', load);
    expect(await read()).toBe(start);
    vi.setSystemTime(new Date(BEIJING_MONDAY_FIRST_SECOND));
    expect(formatBeijing(new Date())).toBe('2026-12-28 00:00:01');
    expect(new Date().toISOString()).toBe('2026-12-27T16:00:01.000Z');
    expect(new Date().getUTCDay()).toBe(0);
    expect(workingHoursBetween(start, Date.now())).toBeCloseTo(1 / 3600, 10);
    expect(await read()).toBe(start);
    vi.setSystemTime(start + 29_999);
    expect(await read()).toBe(start);
    expect(load).toHaveBeenCalledTimes(1);
    vi.setSystemTime(start + 30_000);
    expect(await read()).toBe(start + 30_000);
    expect(load).toHaveBeenCalledTimes(2);
  });
});

it('restores real time when a clock callback rejects', async () => {
  await expect(withBeijingClock(BEIJING_WORKDAY_MORNING, async () => { throw new Error('fixture'); }))
    .rejects.toThrow('fixture');
  expect(vi.isFakeTimers()).toBe(false);
});
