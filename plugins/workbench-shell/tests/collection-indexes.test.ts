import { expect, it, vi } from 'vitest';
import { notificationStore, syncNotifications } from '../src/server/notification-store';
import { syncMcpCollections, type McpDatabase } from '../src/server/mcp-keys';
import { WorkbenchShellPlugin, type HostApp, type HostDatabase } from '../src/server';

type Collection = {
  name: string;
  fields: { name: string }[];
  indexes?: { name?: string; fields: string[] }[];
};

it('registers globally unique short PostgreSQL index names on declared fields', async () => {
  const collections: Collection[] = [];
  const db: HostDatabase = {
    collection(definition) {
      collections.push(definition as Collection);
      return { model: { findByPk: vi.fn(), upsert: vi.fn(), sync: vi.fn() } };
    },
    getCollection: vi.fn(),
    getRepository: vi.fn(),
    sequelize: { query: vi.fn() },
  };
  const app: HostApp = { acl: { allow: vi.fn() }, resourceManager: { define: vi.fn(), use: vi.fn() } };
  await Object.assign(new WorkbenchShellPlugin(), { app, db }).load();

  const names = new Set<string>();
  for (const collection of collections) {
    const fields = new Set(collection.fields.map(field => field.name));
    for (const index of collection.indexes ?? []) {
      const label = collection.name + ' (' + index.fields.join(', ') + ')';
      const name = index.name ?? '';
      expect(name, label).toMatch(/^[a-z0-9_]+$/);
      // Reserve eight bytes below PostgreSQL's 63-byte identifier limit.
      expect(Buffer.byteLength(name, 'utf8'), label).toBeLessThanOrEqual(55);
      expect(names, label).not.toContain(name);
      names.add(name);
      expect(index.fields.length, label).toBeGreaterThan(0);
      for (const field of index.fields) expect(fields, label).toContain(field);
    }
  }
  expect(collections.find(table => table.name === 'sw_mcp_migrated_keys')?.indexes).toEqual([
    { name: 'sw_mcp_migrated_keys_key_id_uidx', fields: ['key_id'], unique: true },
    { name: 'sw_mcp_migrated_keys_sha256_uidx', fields: ['token_sha256'], unique: true },
    { name: 'sw_mcp_migrated_keys_user_created_idx', fields: ['user_id', 'created_at'] },
  ]);
  expect(collections.find(table => table.name === 'sw_user_channel_identities')?.indexes).toEqual([
    { name: 'idx_sw_user_chan_id_user_chan', fields: ['user_id', 'channel'], unique: true },
    { name: 'idx_sw_user_chan_id_chan_ext', fields: ['channel', 'external_id_type', 'external_id'], unique: true },
  ]);
  expect(names.size).toBeGreaterThanOrEqual(14);
});

it('ensures migrated key uniqueness on PostgreSQL after non-destructive sync', async () => {
  const query = vi.fn(async (_sql: string) => []);
  const db: McpDatabase = {
    collection: vi.fn(), getCollection: () => ({ model: { sync: vi.fn() } }), getRepository: vi.fn(),
    sequelize: { getDialect: () => 'postgres', query, transaction: vi.fn() },
  };
  await syncMcpCollections(db);
  expect(query).toHaveBeenCalledWith(
    'CREATE UNIQUE INDEX IF NOT EXISTS sw_mcp_migrated_keys_key_id_uidx ON sw_mcp_migrated_keys (key_id)');
  expect(query).toHaveBeenCalledWith(
    'CREATE UNIQUE INDEX IF NOT EXISTS sw_mcp_migrated_keys_sha256_uidx ON sw_mcp_migrated_keys (token_sha256)');
});

it('ensures PostgreSQL identity uniqueness during sync and once before concurrent cold upserts', async () => {
  const query = vi.fn(async (_sql: string) => []);
  const sync = vi.fn();
  const db: McpDatabase = {
    collection: vi.fn(), getCollection: () => ({ model: { sync } }),
    getRepository: vi.fn().mockReturnValue({
      findOne: async () => ({ id: 1 }), find: async () => [{ roleName: 'member' }],
    }),
    sequelize: { getDialect: () => 'postgres', query, transaction: run => run({}) },
  };
  const ddl = [
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_sw_user_chan_id_user_chan ON sw_user_channel_identities (user_id, channel)',
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_sw_user_chan_id_chan_ext ON sw_user_channel_identities (channel, external_id_type, external_id)',
  ];
  await syncNotifications(db);
  expect(sync).toHaveBeenCalledTimes(3);
  expect(query.mock.calls.map(([sql]) => sql)).toEqual(ddl);
  query.mockClear();
  const input = { userId: 1, externalId: 'ou_test', externalIdType: 'open_id' as const };
  await notificationStore(db).upsertUserChannelIdentity(input);
  expect(query.mock.calls[0]?.[0]).toContain('INSERT INTO sw_user_channel_identities');
  query.mockClear();
  const cold = notificationStore({ ...db });
  await Promise.all([cold.upsertUserChannelIdentity(input), cold.upsertUserChannelIdentity(input)]);
  const statements = query.mock.calls.map(([sql]) => sql);
  expect(statements.slice(0, 2)).toEqual(ddl);
  expect(statements.filter(sql => sql.startsWith('CREATE'))).toEqual(ddl);
  expect(statements.filter(sql => sql.includes('ON CONFLICT (user_id,channel)'))).toHaveLength(2);
});
