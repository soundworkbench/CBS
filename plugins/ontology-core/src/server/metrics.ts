import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ActionError, READ_ROLES, requireRole, ROLE, visibleTo, type Actor } from './authorization';
import { TABLE } from './collections';
import { digest } from './integrity';
import { appendAudit } from './service';
import { scanRows, type Reader, type Store } from './store';
import { jsonObject, key, page, parse, version, visibilityRoles } from './validation';

const dimensions = z.array(key).max(12).refine(values => new Set(values).size === values.length);
const definition = z.object({
  metric_code: key, display_name: key, domain_id: key, description: z.string().max(4000).default(''),
  measure_spec_json: jsonObject.default({}), allowed_dimensions_json: dimensions.default([]),
  source_view_key: key, visibility_roles_json: visibilityRoles, status: z.enum(['active', 'deprecated']).default('active'),
}).strict();
const upsert = definition.extend({ lock_version: version.optional() });
const query = z.object({ metric_code: key, dimensions: dimensions.default([]) }).strict();
const listing = z.object({ ...page, domain_id: key.optional() }).strict();

export type MetricView = z.infer<typeof definition> & {
  id: string; lock_version: number; created_at: string; updated_at: string;
};
type MetricRow = { dimensions: Record<string, string | null>; value: number };
type Executor = (reader: Reader, dimensions: readonly string[]) => Promise<MetricRow[]>;

function countBy(table: typeof TABLE.entities | typeof TABLE.conflicts): Executor {
  return async (reader, fields) => {
    const groups = new Map<string, MetricRow>();
    const where = table === TABLE.entities ? { expired_at: null } : {};
    if (!fields.length) groups.set('[]', { dimensions: {}, value: 0 });
    for await (const row of scanRows<Record<string, string | null>>(reader, table, where, ['id', ...fields])) {
      const values = fields.map(name => row[name] ?? null);
      const group = JSON.stringify(values);
      const current = groups.get(group);
      if (current) current.value++;
      else groups.set(group, {
        dimensions: Object.fromEntries(fields.map((name, i) => [name, values[i]!])), value: 1,
      });
    }
    return Array.from(groups.values());
  };
}

export class MetricQueryRegistry {
  private readonly sources = new Map<string, { fields: Set<string>; execute: Executor }>();

  constructor() {
    this.register('ontology_entity_counts', ['entity_type', 'owner_line', 'status'], countBy(TABLE.entities));
    this.register('ontology_conflict_summary', ['entity_type', 'conflict_kind', 'state'], countBy(TABLE.conflicts));
  }

  register(name: string, fields: readonly string[], execute: Executor) {
    if (this.sources.has(name)) throw new Error('Metric source already registered');
    const source = { fields: new Set(fields), execute };
    this.sources.set(name, source);
    return () => {
      if (this.sources.get(name) === source) this.sources.delete(name);
    };
  }

  resolve(name: string, fields: readonly string[]) {
    const source = this.sources.get(name);
    if (!source || fields.some(field => !source.fields.has(field))) {
      throw new ActionError(400, 'Unsupported metric source or dimension');
    }
    return source.execute;
  }
}

export class MetricService {
  constructor(private readonly store: Store, private readonly registry = new MetricQueryRegistry()) {}

  async activeViews(actor: Actor, domain_id?: string) {
    requireRole(actor, ...READ_ROLES);
    const views = [];
    const where = { status: 'active', ...(domain_id && { domain_id }) };
    for await (const row of scanRows<MetricView>(this.store, TABLE.metrics, where)) {
      if (visibleTo(actor, row)) views.push(row);
    }
    return views;
  }

  async listMetrics(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    const { domain_id, offset, limit } = parse(listing, input);
    const rows = await this.activeViews(actor, domain_id);
    return { items: rows.slice(offset, offset + limit), nextOffset: rows.length > offset + limit ? offset + limit : null };
  }

  async upsertMetricView(actor: Actor, input: unknown) {
    requireRole(actor, ROLE.admin, ROLE.steward);
    const { lock_version, ...values } = parse(upsert, input);
    return this.store.write(async tx => {
      const before = await tx.one<MetricView>(TABLE.metrics, { metric_code: values.metric_code });
      if ((before && !visibleTo(actor, before)) || !visibleTo(actor, values)) {
        throw new ActionError(403, 'Metric unavailable');
      }
      this.registry.resolve(values.source_view_key, values.allowed_dimensions_json);
      const now = new Date().toISOString();
      const row = {
        ...values, id: before?.id ?? randomUUID(), created_at: before?.created_at ?? now, updated_at: now,
        lock_version: before ? before.lock_version + 1 : 0,
      };
      if (before) {
        if (lock_version !== before.lock_version ||
            !await tx.update(TABLE.metrics, { id: before.id, lock_version }, row)) {
          throw new ActionError(409, 'Metric changed. Reload before editing');
        }
      } else {
        if (lock_version) throw new ActionError(409, 'Metric unavailable');
        await tx.insert(TABLE.metrics, row);
      }
      await appendAudit(tx, 'upsertMetricView', actor, {
        target: row.id, entityType: 'metric_view',
        before: before && digest(before), after: digest(row),
      }, { lock_version: row.lock_version });
      return row;
    });
  }

  async queryMetric(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    const { metric_code, dimensions } = parse(query, input);
    const view = await this.store.one<MetricView>(TABLE.metrics, { metric_code, status: 'active' });
    if (!view || !visibleTo(actor, view)) throw new ActionError(403, 'Metric unavailable');
    if (!Array.isArray(view.allowed_dimensions_json) ||
        dimensions.some(name => !view.allowed_dimensions_json.includes(name))) {
      throw new ActionError(400, 'Dimension unavailable');
    }
    const execute = this.registry.resolve(view.source_view_key, dimensions);
    const reader = { one: this.store.one.bind(this.store), list: this.store.list.bind(this.store) };
    const rows = await execute(reader, dimensions);
    return { metric_code, display_name: view.display_name, dimensions, rows };
  }
}
