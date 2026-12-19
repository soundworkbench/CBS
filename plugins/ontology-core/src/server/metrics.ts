import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ActionError, READ_ROLES, requireRole, ROLE, type Actor } from './authorization';
import { TABLE } from './collections';
import { auditChange, batches, paginate, visibility, visible } from './knowledge-access';
import type { Reader, Store } from './store';
import { jsonObject, key, page, parse, version } from './validation';

const identifier = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,99}$/);
const dimensions = z.array(identifier).max(20).refine(names => new Set(names).size === names.length);
const definition = z.object({
  metric_code: key, display_name: key, domain_id: key, description: z.string().max(4000).default(''),
  source_view_key: identifier, measure_spec_json: jsonObject.default({}),
  allowed_dimensions_json: dimensions.default([]), visibility_roles_json: visibility.optional(),
  status: z.enum(['active', 'deprecated']).optional(), lock_version: version.optional(),
}).strict();
const query = z.object({ metric_code: key, dimensions: dimensions.default([]) }).strict();
const list = z.object({ domain_id: key.optional(), ...page }).strict();

export type MetricView = Required<z.output<typeof definition>> & {
  id: string; lock_version: number; created_at: string; updated_at: string;
};
type Row = { dimensions: Record<string, string | null>; value: number };
export type MetricExecutor = (input: {
  reader: Reader; actor: Actor; metric: MetricView; dimensions: string[];
}) => Promise<Row[]>;

function countBy(table: typeof TABLE.entities | typeof TABLE.conflicts): MetricExecutor {
  return async ({ reader, dimensions }) => {
    const where = table === TABLE.entities ? { expired_at: null } : {};
    const groups = new Map<string, Row>();
    if (!dimensions.length) groups.set('[]', { dimensions: {}, value: 0 });
    for await (const rows of batches<Record<string, string | null>>(reader, table, where, ['id', ...dimensions])) {
      for (const row of rows) {
        const values = dimensions.map(name => row[name] ?? null);
        const key = JSON.stringify(values);
        let group = groups.get(key);
        if (!group) {
          group = { dimensions: Object.fromEntries(dimensions.map((name, i) => [name, values[i]!])), value: 0 };
          groups.set(key, group);
        }
        group.value++;
      }
    }
    return [...groups.values()];
  };
}

export class MetricQueryRegistry {
  private readonly sources = new Map<string, { execute: MetricExecutor; allowed: Set<string> }>();

  constructor() {
    this.register('ontology_entity_counts', ['entity_type', 'owner_line', 'status'], countBy(TABLE.entities));
    this.register('ontology_conflict_summary', ['entity_type', 'state', 'conflict_kind', 'assignee_role'], countBy(TABLE.conflicts));
  }

  register(source: string, fields: string[], execute: MetricExecutor) {
    identifier.parse(source);
    if (this.sources.has(source)) throw new Error('Metric source already registered');
    const entry = { execute, allowed: new Set(dimensions.parse(fields)) };
    this.sources.set(source, entry);
    return () => {
      if (this.sources.get(source) === entry) this.sources.delete(source);
    };
  }

  resolve(source: string, fields: string[]) {
    const entry = this.sources.get(source);
    if (!entry) throw new ActionError(403, 'Metric source unavailable');
    if (!fields.every(name => entry.allowed.has(name))) throw new ActionError(400, 'Invalid metric dimension');
    return entry.execute;
  }
}

export async function visibleMetrics(reader: Reader, actor: Actor, domain_id?: string) {
  const items: MetricView[] = [];
  const where = { status: 'active', ...(domain_id && { domain_id }) };
  for await (const rows of batches<MetricView>(reader, TABLE.metrics, where)) {
    items.push(...rows.filter(row => visible(actor, row)));
  }
  return items;
}

export class MetricService {
  constructor(private readonly store: Store, private readonly registry: MetricQueryRegistry) {}

  async listMetrics(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    const params = parse(list, input);
    return paginate(await visibleMetrics(this.store, actor, params.domain_id), params);
  }

  async upsertMetricView(actor: Actor, input: unknown) {
    requireRole(actor, ROLE.admin, ROLE.steward);
    const { lock_version, ...data } = parse(definition, input);
    this.registry.resolve(data.source_view_key, data.allowed_dimensions_json);
    return this.store.write(async tx => {
      const before = await tx.one<MetricView>(TABLE.metrics, { metric_code: data.metric_code });
      if (before && !visible(actor, before)) throw new ActionError(403, 'Metric unavailable');
      const changed = new ActionError(409, 'Metric changed. Reload before editing');
      if (before ? before.lock_version !== lock_version : (lock_version ?? 0) !== 0) throw changed;
      const now = new Date().toISOString();
      const metric: MetricView = {
        ...data, id: before?.id ?? randomUUID(), created_at: before?.created_at ?? now, updated_at: now,
        visibility_roles_json: data.visibility_roles_json ?? before?.visibility_roles_json ?? [],
        status: data.status ?? before?.status ?? 'active',
        lock_version: before ? before.lock_version + 1 : 0,
      };
      if (before) {
        if (!await tx.update(TABLE.metrics, { id: before.id, lock_version }, metric)) throw changed;
      } else {
        await tx.insert(TABLE.metrics, metric);
      }
      await auditChange(tx, 'upsertMetricView', actor, 'metric', before, metric, now);
      return metric;
    });
  }

  async queryMetric(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    const { metric_code, dimensions } = parse(query, input);
    const metric = await this.store.one<MetricView>(TABLE.metrics, { metric_code, status: 'active' });
    if (!metric || !visible(actor, metric) || !Array.isArray(metric.allowed_dimensions_json)) {
      throw new ActionError(403, 'Metric unavailable');
    }
    if (!dimensions.every(name => metric.allowed_dimensions_json.includes(name))) {
      throw new ActionError(400, 'Dimension not allowed');
    }
    const execute = this.registry.resolve(metric.source_view_key, dimensions);
    const reader: Reader = { list: this.store.list.bind(this.store), one: this.store.one.bind(this.store) };
    const rows = await execute({ reader, actor, metric, dimensions });
    return {
      metric_code, metric_id: metric.id, display_name: metric.display_name, dimensions,
      rows: rows.map(row => ({
        dimensions: Object.fromEntries(dimensions.map(name => [name, row.dimensions[name] ?? null])),
        value: z.number().finite().parse(row.value),
      })),
    };
  }
}
