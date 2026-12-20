import { expect, it, vi } from 'vitest';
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
  expect(names.size).toBeGreaterThanOrEqual(14);
});
