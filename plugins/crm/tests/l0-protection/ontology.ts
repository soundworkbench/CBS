import { randomUUID } from 'node:crypto';
import { ROLE } from '../../../ontology-core/src/server/authorization';
import { ONTOLOGY_COLLECTIONS, TABLE, type TableName } from '../../../ontology-core/src/server/collections';
import { runIngestBatch } from '../../../ontology-core/src/server/ingestor';
import { NativeStore, type HostDatabase, type Writer } from '../../../ontology-core/src/server/store';
import { ingestBatchInput } from '../../../ontology-core/src/server/validation';
import type { DealFixture, Row } from '../deal-fixture';

const actor = { id: 'synthetic-import', roles: [ROLE.integration] };
export const customer = {
  urn: 'urn:erp:customer:l0', native_id: 'l0', canonical_code: 'BP-L0', display_name: '合成台账客户',
};
export const batch = (source_system = 'erp', entity_type = 'customer', items: Row[] = [customer]) =>
  ingestBatchInput.parse({ source_system, entity_type, items });

// For a disposable NocoBase host before plugin activation. The host owns sync and teardown.
export async function migrateHost(db: HostDatabase) {
  const store = new NativeStore(db);
  for (const definition of ONTOLOGY_COLLECTIONS) {
    store.protect(definition.name, db.collection(definition).model);
  }
  await db.sync();
  return (now: Date, input = batch()) => store.write(tx => runIngestBatch(tx, actor, input, now));
}

type Pg = DealFixture['pg'];
type Query = Pick<Pg, 'query'>;
const ident = (name: string) => '"' + name.replaceAll('"', '""') + '"';

// PGlite adapter for the same full set of native collection migrations. No private copy of the run schema.
export async function migrateLocal(pg: Pg) {
  const types: Record<string, string> = {
    date: 'timestamptz', double: 'double precision', bigInt: 'bigint', integer: 'integer',
    json: 'json', uuid: 'uuid', boolean: 'boolean', text: 'text',
  };
  for (const { name, fields, indexes } of ONTOLOGY_COLLECTIONS) {
    const columns = fields.map(field => {
      const type = field.type === 'string' ? 'varchar(' + (field.length ?? 255) + ')' : types[field.type];
      if (!type) throw new Error('Unknown ontology column type');
      const value = field.defaultValue;
      const literal = typeof value === 'string' ? "'" + value.replaceAll("'", "''") + "'" : String(value);
      return [ident(field.name), type, field.primaryKey ? 'PRIMARY KEY' : '', field.unique ? 'UNIQUE' : '',
        field.allowNull ? '' : 'NOT NULL', value === undefined ? '' : 'DEFAULT ' + literal].join(' ');
    });
    await pg.query('CREATE TABLE ' + ident(name) + ' (' + columns.join(',') + ')');
    for (const index of indexes) {
      await pg.query('CREATE ' + (index.unique ? 'UNIQUE ' : '') + 'INDEX ' + ident(index.name) +
        ' ON ' + ident(name) + ' (' + index.fields.map(ident).join(',') + ')');
    }
  }
}

function writer(tx: Query): Writer {
  function where(filter: Row, bind: unknown[]) {
    return Object.entries(filter).map(([name, value]) =>
      ident(name) + (value === null ? ' IS NULL' : ' = $' + bind.push(value))).join(' AND ') || 'TRUE';
  }
  async function list<T>(table: TableName, filter: Row, order: string[][], limit: number, offset: number) {
    const bind: unknown[] = [];
    const sort = order.map(([name, direction]) => ident(name) + (direction === 'DESC' ? ' DESC' : ' ASC'));
    const sql = 'SELECT * FROM ' + ident(table) + ' WHERE ' + where(filter, bind) +
      (sort.length ? ' ORDER BY ' + sort.join(',') : '') + ' LIMIT $' + bind.push(limit) + ' OFFSET $' + bind.push(offset);
    return (await tx.query<T>(sql, bind)).rows;
  }
  const encode = (value: unknown) => value && typeof value === 'object' ? JSON.stringify(value) : value;
  return {
    list,
    async one<T>(table: TableName, filter = {}, order: string[][] = []) {
      return (await list<T>(table, filter, order, 1, 0))[0] ?? null;
    },
    async insert(table, values) {
      const columns = Object.keys(values).map(ident);
      const slots = columns.map((_, i) => '$' + (i + 1));
      await tx.query('INSERT INTO ' + ident(table) + ' (' + columns.join(',') + ') VALUES (' + slots.join(',') + ')',
        Object.values(values).map(encode));
    },
    async update(table, filter, values) {
      const bind: unknown[] = [];
      const changes = Object.entries(values).map(([name, value]) => ident(name) + '=$' + bind.push(encode(value)));
      const sql = 'UPDATE ' + ident(table) + ' SET ' + changes.join(',') + ' WHERE ' + where(filter, bind);
      return (await tx.query(sql, bind)).affectedRows === 1;
    },
  };
}

export function ingest(pg: Pg, now: Date, input = batch()) {
  return pg.transaction(tx => runIngestBatch(writer(tx), actor, input, now));
}

// The upstream scheduler owns open/failed markers. Only the ingestor can publish completion.
export function interrupt(pg: Pg, now: Date, status: 'running' | 'failed') {
  return writer(pg).insert(TABLE.syncRuns, {
    id: randomUUID(), source_system: 'erp', entity_type: 'customer', status,
    started_at: now.toISOString(), finished_at: status === 'failed' ? now.toISOString() : null,
  });
}
