import { expect, it, vi } from 'vitest';
import { addWorkingDays, canPerformPolicyAction, workCalendar, workingHoursBetween } from '../src/shared/platform-config';
import { platformConfigRegistry } from '../src/shared/server-registry';
import { createPlatformConfigService, syncPlatformConfigs } from '../src/server/platform-config';
import type { McpDatabase } from '../src/server/mcp-keys';
import { shellFixture } from './shell-fixture';

const key = { namespace: 'platform', module: 'product_lines' };
const actor = { userId: '3', roles: ['admin'] };
const lines = (label: string) => ({ items: [{ code: 'A', label, enabled: true, order: 1 }] });
const change = { ...key, expectedVersion: 0, payload: lines('First') };
const write = { ...change, actor, operation: 'change' as const };

it('isolates registrations by database, protects defaults and filters the runtime catalog', async () => {
  const { db, session } = await shellFixture();
  const registry = platformConfigRegistry(db);
  const service = createPlatformConfigService(db as unknown as McpDatabase);
  expect(await service.list()).toMatchObject([
    { module: 'product_lines', value: { items: [] }, version: 0, source: 'default' },
    { module: 'work_calendar', value: { holidays: [], workdays: [], utcOffsetMinutes: 480 } },
    { module: 'rbac_policies', value: { rules: [] } },
  ]);
  const entry = { namespace: 'sample', module: 'flags', title: 'Flags', defaultValue: { active: true },
    validate: (value: unknown) => typeof value === 'object', editableRoles: ['editor'], readRoles: ['editor'] };
  const remove = registry.register(entry);
  entry.defaultValue.active = false;
  expect(() => registry.register(entry)).toThrow();
  expect(platformConfigRegistry({ sequelize: {} }).get('sample', 'flags')).toBeUndefined();
  expect(await service.list('sample')).toMatchObject([{ value: { active: true } }]);
  expect(await session('platformConfigList')).toMatchObject([{ module: 'product_lines' }, { module: 'work_calendar' }]);
  await expect(session('platformConfigList', { namespace: 'sample' })).rejects.toThrow('403');
  await expect(session('platformConfigRuntime', { ...key, module: 'rbac_policies' })).rejects.toThrow('403');
  const custom = { namespace: 'sample', module: 'flags', expectedVersion: 0 };
  for (const payload of [{ nested: [{ user_id: '7' }] }, { nested: { phone: 'hidden' } },
    { nested: ['oc' + '_' + 'a'.repeat(12)] }]) {
    await expect(session('platformConfigChange', { ...custom, payload }, '1', 'editor')).rejects.toThrow('400');
  }
  await session('platformConfigChange', { ...custom, payload: { active: false } }, '1', 'editor');
  expect(await session('platformConfigRuntime', { namespace: 'sample', module: 'flags' }, '1', 'editor'))
    .toEqual({ value: { active: false }, version: 1, source: 'db' });
  remove();
  await expect(service.get('sample', 'flags')).rejects.toMatchObject({ status: 400 });
});

it('keeps changes and rollback append-only, rechecks the version and rolls back failed snapshot inserts', async () => {
  const { session, sql } = await shellFixture();
  const admin = (action: string, input: Record<string, unknown>) => session('platformConfig' + action, input, '3', 'admin');
  expect(await admin('Change', change)).toEqual({ value: change.payload, source: 'db', version: 1 });
  await expect(admin('Change', change)).rejects.toThrow('409');
  const second = lines('Second');
  await admin('Change', { ...change, expectedVersion: 1, payload: second });
  const rollback = { ...key, targetVersion: 1, expectedVersion: 2 };
  await expect(admin('Rollback', { ...rollback, targetVersion: 42 })).rejects.toThrow('400');
  expect(await admin('Rollback', rollback)).toEqual({ value: change.payload, source: 'db', version: 3 });
  await expect(admin('Rollback', rollback)).rejects.toThrow('409');
  sql.exec(`CREATE TRIGGER fail_snapshot BEFORE INSERT ON wb_platform_config_snapshots
    BEGIN SELECT RAISE(ABORT, 'snapshot unavailable'); END`);
  await expect(admin('Change', { ...change, payload: second, expectedVersion: 3 })).rejects.toThrow('snapshot unavailable');
  expect(await session('platformConfigRuntime', key)).toEqual({ value: change.payload, source: 'db', version: 3 });
  expect(await admin('History', key)).toMatchObject([
    { version: 3, operation: 'rollback', previous: second, payload: change.payload, actor: '3' },
    { version: 2, operation: 'change', previous: change.payload, payload: second },
    { version: 1, operation: 'change', previous: { items: [] }, payload: change.payload },
  ]);
});

it('allows just one writer after overlapping reads of either default or stored state', async () => {
  const { db } = await shellFixture();
  // Interleave both readers before their conditional SQL writes on a single in-memory connection.
  await db.sequelize.transaction(async tx => {
    const service = createPlatformConfigService(db as unknown as McpDatabase, tx);
    for (const expectedVersion of [0, 1]) {
      const results = await Promise.allSettled(['Left', 'Right'].map(label =>
        service.change({ ...write, payload: lines(label), expectedVersion })));
      expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
      expect(results.find(r => r.status === 'rejected')).toMatchObject({ reason: { status: 409, code: 'VERSION_CONFLICT' } });
    }
    expect(await service.history('platform', 'product_lines')).toHaveLength(2);
  });
});

it('uses verified active grants and denies untrusted input, personal data and read-only sessions', async () => {
  const { session, actions, context } = await shellFixture();
  const save = (input: Record<string, unknown>) => session('platformConfigChange', input, '3', 'admin');
  await expect(session('platformConfigRuntime', key, '99')).rejects.toThrow('401');
  await expect(session('platformConfigChange', change, '1', 'admin')).rejects.toThrow('403');
  await expect(session('platformConfigChange', change, '3', 'member')).rejects.toThrow('403');
  await expect(session('platformConfigHistory', key)).rejects.toThrow('403');
  await expect(session('platformConfigRollback', { ...key, targetVersion: 1, expectedVersion: 0 })).rejects.toThrow('403');
  for (const flags of [{ isPerspective: true }, { readOnly: true }, { authTokenRole: 'admin' }]) {
    const ctx = context('platformConfigChange', 'POST', change, '3', 'admin');
    Object.assign(ctx.state, flags);
    await expect(actions.platformConfigChange!(ctx, async () => undefined)).rejects.toThrow('403');
  }
  for (const patch of [{ namespace: '../test' }, { module: 'missing' }, { actor }, { expectedVersion: '0' },
    { payload: { items: [...change.payload.items, ...change.payload.items] } }, { payload: { ...change.payload, extra: true } },
    { module: 'rbac_policies', payload: { rules: [{ domain: 'a', action: 'b', allowedRoles: ['*'] }] } }]) {
    await expect(save({ ...change, ...patch })).rejects.toThrow('400');
  }
  for (const value of [['sample', 'example.org'].join('@'), '13' + '0'.repeat(9), '1'.repeat(17) + 'X',
    ...['ou', 'oc', 'on'].map(prefix => prefix + '_' + 'x'.repeat(12))]) {
    await expect(save({ ...change, payload: lines(value) })).rejects.toThrow('400');
  }
  expect(await session('platformConfigRuntime', key)).toMatchObject({ version: 0 });
});

it('installs short PostgreSQL unique indexes and the immutable 42501 trigger only on PostgreSQL', async () => {
  const query = vi.fn(async (_statement: string) => []);
  const db: McpDatabase = {
    getRepository: vi.fn(), collection: vi.fn(), getCollection: () => ({ model: { sync: vi.fn() } }),
    sequelize: { getDialect: () => 'sqlite', query, transaction: vi.fn() },
  };
  await syncPlatformConfigs(db);
  expect(query).not.toHaveBeenCalled();
  db.sequelize.getDialect = () => 'postgres';
  await syncPlatformConfigs(db);
  const ddl = query.mock.calls.flat().join('\n');
  expect(ddl).toContain('UNIQUE INDEX IF NOT EXISTS uq_wb_plat_cfg_ns_mod ON wb_platform_configs (namespace, module)');
  expect(ddl).toContain('UNIQUE INDEX IF NOT EXISTS uq_wb_plat_snap_ns_mod_ver ON wb_platform_config_snapshots (namespace, module, version)');
  expect(ddl).toContain('CREATE TRIGGER wb_platform_config_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON wb_platform_config_snapshots');
  expect(ddl).toContain('EXECUTE FUNCTION wb_platform_reject_mutation()');
  expect(ddl).toMatch(/RAISE EXCEPTION .* USING ERRCODE = '42501'/);
  expect(ddl).toContain('ALTER COLUMN previous TYPE jsonb');
});

it('counts local hours and shifts across weekends, a makeup Saturday and a holiday', () => {
  const calendar = { utcOffsetMinutes: 480, holidays: ['2026-01-05'], workdays: ['2026-01-03'] };
  const friday = '2026-01-02T15:30:00Z';
  expect(workingHoursBetween(friday, '2026-01-05T17:00:00Z', calendar)).toBe(25.5);
  expect(workingHoursBetween(friday, '2026-01-02T17:00:00Z')).toBe(0.5);
  const tuesday = addWorkingDays(friday, 2, calendar);
  expect(tuesday.toISOString()).toBe('2026-01-06T15:30:00.000Z');
  expect(addWorkingDays(tuesday, -2, calendar)).toEqual(new Date(friday));
  expect(workCalendar.safeParse({ ...calendar, holidays: calendar.workdays }).success).toBe(false);
  expect(workCalendar.safeParse({ ...calendar, holidays: ['2026-02-29'] }).success).toBe(false);
});

it('requires an exact rule, valid matrix and explicitly allowed role even for root', () => {
  const rule = { domain: 'sample', action: 'list', allowedRoles: ['reader'], mcpTier: 'read', dataScope: 'own' };
  const policy = { rules: [rule] };
  expect(canPerformPolicyAction(['reader'], policy, 'sample', 'list')).toBe(true);
  expect(canPerformPolicyAction(['root'], policy, 'sample', 'list')).toBe(false);
  expect(canPerformPolicyAction(['reader'], policy, 'other', 'list')).toBe(false);
  expect(canPerformPolicyAction(['reader'], policy, 'sample', 'write')).toBe(false);
  for (const invalid of [null, {}, { rules: [rule, rule] }, { rules: [{ ...rule, mcpTier: 'invalid' }] }]) {
    expect(canPerformPolicyAction(['reader'], invalid, 'sample', 'list')).toBe(false);
  }
});
