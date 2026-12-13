import type { Conflict, ConflictEvidence } from '../src/contracts';
import { ROLE } from '../src/server/authorization';
import { TABLE, type TableName } from '../src/server/collections';
import { statementHash } from '../src/server/conflict-workflow';
import type { Reader, Store, Writer } from '../src/server/store';

export const SELECTED_ID = '550e8400-e29b-41d4-a716-446655440101';
export const maker = { id: 'fixture-maker', roles: [ROLE.steward] };
export const decider = { id: 'fixture-decider', roles: [ROLE.reviewer] };
export const evidence: ConflictEvidence = {
  entity_type: 'product_model', conflict_kind: 'fixed',
  candidate_a_urn: 'urn:reference:sample-a', candidate_b_urn: 'urn:incoming:sample-b',
  match_probability: 0.79, waterfall_weights_json: { model_code: 4.38, display_name: -0.5 },
  provenance_json: { source_urns: ['urn:reference:sample-a', 'urn:incoming:sample-b'] },
};
export const conflict: Conflict = {
  ...evidence, id: SELECTED_ID, state: 'new', statement_hash: statementHash(evidence),
  assignee_role: null, created_by_user_id: maker.id, decided_by_user_id: null,
  decision_action: null, resolution_payload_json: null, lock_version: 0,
};
type Row = Record<string, unknown>;

const term = Symbol('keyword');
function matching(rows: Row[], where: Row) {
  const keyword = (where as { [term]?: string })[term];
  return rows.filter(row => Object.entries(where).every(([key, value]) =>
    Array.isArray(value) ? value.includes(row[key]) : row[key] === value) &&
    (!keyword || [row.display_name, row.canonical_code].some(value => String(value).toLowerCase().includes(keyword))));
}

export class MemoryStore implements Store {
  tables = new Map<TableName, Row[]>();
  private tail = Promise.resolve();
  failAudit = false;

  private access(tables: Map<TableName, Row[]>): Writer {
    const list: Reader['list'] = async <T>(table: TableName, where: Row, order: string[][], limit: number, offset: number) => {
      const rows = matching(tables.get(table) ?? [], where);
      for (const [key, direction] of [...order].reverse()) {
        rows.sort((left, right) => {
          if (!key) return 0;
          const delta = key === 'seq_id' ? Number(left[key]) - Number(right[key]) :
            String(left[key]).localeCompare(String(right[key]));
          return direction === 'DESC' ? -delta : delta;
        });
      }
      return structuredClone(rows.slice(offset, offset + limit)) as T[];
    };
    return {
      list,
      one: async <T>(table: TableName, where: Row = {}, order: string[][] = []) =>
        (await list<T>(table, where, order, 1, 0))[0] ?? null,
      insert: async (table, values) => {
        if (table === TABLE.audit && this.failAudit) throw new Error('fixture transaction failure');
        tables.set(table, [...tables.get(table) ?? [], structuredClone(values)]);
      },
      update: async (table, where, values) => {
        const row = tables.get(table)?.find((row) => Object.entries(where).every(([key, value]) => row[key] === value));
        if (!row) return false;
        Object.assign(row, structuredClone(values));
        return true;
      },
    };
  }

  one<T>(table: TableName, where?: Row, order?: string[][]) {
    return this.access(this.tables).one<T>(table, where, order);
  }

  list<T>(table: TableName, where: Row, order: string[][], limit: number, offset: number) {
    return this.access(this.tables).list<T>(table, where, order, limit, offset);
  }

  async count(table: TableName, where: Row) {
    return matching(this.tables.get(table) ?? [], where).length;
  }

  entitySearch(keyword: string): Row {
    return { [term]: keyword.toLowerCase() };
  }

  write<T>(callback: (tx: Writer) => Promise<T>) {
    const work = this.tail.then(async () => {
      const snapshot = structuredClone(this.tables);
      const output = await callback(this.access(snapshot));
      this.tables = snapshot;
      return output;
    });
    this.tail = work.then(() => undefined, () => undefined);
    return work;
  }
}
