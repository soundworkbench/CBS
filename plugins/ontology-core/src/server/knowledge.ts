import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ENTITY_TYPES, type DirectoryEntity } from '../contracts';
import { ActionError, READ_ROLES, requireRole, ROLE, type Actor } from './authorization';
import { TABLE } from './collections';
import { auditChange, batches, paginate, visibility, visible } from './knowledge-access';
import { visibleMetrics, type MetricView } from './metrics';
import { activeEntityOrModel, listEntitiesPage } from './service';
import type { Reader, Store } from './store';
import { jsonObject, key, page, parse, version } from './validation';

const reviewRoles = [ROLE.admin, ROLE.steward, ROLE.reviewer];
const domain = z.object({ domain_id: key.optional() }).strict();
const search = domain.extend({ keyword: key.optional(), limit: page.limit });
const draft = z.object({
  snippet_key: key, domain_id: key, entity_ref: z.string().uuid().nullable().default(null),
  title: key, content: z.string().trim().min(1).max(32000),
  visibility_roles_json: visibility.default([]), provenance_json: jsonObject.default({}),
}).strict();
const review = z.object({
  id: z.string().uuid(), lock_version: version, action: z.enum(['approve', 'reject', 'archive']),
  review_note: z.string().trim().max(2000).nullable().default(null),
}).strict();
const feedback = z.object({
  ref_type: z.enum(['entity', 'snippet', 'metric']), ref_id: z.string().uuid(),
  tool_name: key, useful: z.boolean(), note: z.string().trim().max(2000).nullable().default(null),
}).strict();
type Feedback = z.output<typeof feedback>;
type Snippet = z.output<typeof draft> & {
  id: string; layer: 'modeled' | 'learned'; status: 'draft' | 'approved' | 'rejected' | 'archived';
  created_by: string; reviewed_by: string | null; review_note: string | null; superseded_by: string | null;
  lock_version: number; created_at: string; updated_at: string;
};

async function* snippets(reader: Reader, actor: Actor, status: 'approved' | 'draft',
  filters: { domain_id?: string; entity_ref?: string; id?: string }) {
  for (const layer of ['modeled', 'learned']) {
    for await (const rows of batches<Snippet>(reader, TABLE.snippets, { ...filters, status, layer })) {
      const allowed = rows.filter(row => visible(actor, row));
      // Resolve precedence across the entire key space, even if a model is
      // outside this actor's scope, search term, entity or current page.
      const hidden = new Set<string>();
      if (allowed.length && status === 'approved' && layer === 'learned') {
        const where = { snippet_key: allowed.map(row => row.snippet_key), status, layer: 'modeled' };
        for await (const models of batches<Snippet>(reader, TABLE.snippets, where, ['snippet_key'])) {
          for (const model of models) hidden.add(model.snippet_key);
        }
      }
      for (const row of allowed) if (!hidden.has(row.snippet_key)) yield row;
    }
  }
}

async function published(reader: Reader, actor: Actor, filters: { domain_id?: string; entity_ref?: string },
  keyword = '', limit = Infinity) {
  const items: Snippet[] = [];
  for await (const row of snippets(reader, actor, 'approved', filters)) {
    if ([row.snippet_key, row.title, row.content].some(text => text.toLowerCase().includes(keyword))) {
      items.push(row);
      if (items.length === limit) break;
    }
  }
  return items;
}

async function requireReference(tx: Reader, actor: Actor, { ref_type, ref_id }: Feedback) {
  if (ref_type === 'entity') return activeEntityOrModel(tx, ref_id);
  if (ref_type === 'snippet') {
    const result = await snippets(tx, actor, 'approved', { id: ref_id }).next();
    if (!result.done) return;
  } else {
    const metric = await tx.one<MetricView>(TABLE.metrics, { id: ref_id, status: 'active' });
    if (metric && visible(actor, metric)) return;
  }
  throw new ActionError(403, 'Reference unavailable');
}

function filterDomain(domain_id?: string) {
  return domain_id ? { domain_id } : {};
}

export class KnowledgeService {
  constructor(private readonly store: Store) {}

  async searchKnowledge(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    const { keyword, limit, domain_id } = parse(search, input);
    const term = keyword?.toLowerCase() ?? '';
    const entity_type = ENTITY_TYPES.find(type => type === domain_id);
    const entities = domain_id && !entity_type ? [] :
      (await listEntitiesPage(this.store, { keyword, limit, ...(entity_type && { entity_type }) })).items;
    const metrics = await visibleMetrics(this.store, actor, domain_id);
    return {
      entities,
      snippets: await published(this.store, actor, filterDomain(domain_id), term, limit),
      metrics: metrics.filter(row => [row.metric_code, row.display_name, row.description]
        .some(text => text.toLowerCase().includes(term))).slice(0, limit),
    };
  }

  async forEntity(actor: Actor, entity_ref: string) {
    requireRole(actor, ...READ_ROLES);
    return published(this.store, actor, { entity_ref });
  }

  async listDomains(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    parse(z.object({}).strict(), input);
    const domains = new Set<string>(ENTITY_TYPES);
    for await (const row of snippets(this.store, actor, 'approved', {})) domains.add(row.domain_id);
    for (const row of await visibleMetrics(this.store, actor)) domains.add(row.domain_id);
    return { domains: [...domains].sort() };
  }

  async proposeDraft(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    const data = parse(draft, input);
    return this.store.write(async tx => {
      if (data.entity_ref) await activeEntityOrModel(tx, data.entity_ref);
      const now = new Date().toISOString();
      const row: Snippet = {
        ...data, id: randomUUID(), layer: 'learned', status: 'draft', created_by: actor.id,
        reviewed_by: null, review_note: null, superseded_by: null, lock_version: 0, created_at: now, updated_at: now,
      };
      await tx.insert(TABLE.snippets, row);
      await auditChange(tx, 'proposeDraft', actor, 'snippet', null, row, now);
      return row;
    });
  }

  async listDrafts(actor: Actor, input: unknown) {
    requireRole(actor, ...reviewRoles);
    const params = parse(domain.extend(page), input);
    const items: Snippet[] = [];
    for await (const row of snippets(this.store, actor, 'draft', filterDomain(params.domain_id))) {
      items.push(row);
      if (items.length > params.offset + params.limit) break;
    }
    return paginate(items, params);
  }

  async reviewDraft(actor: Actor, input: unknown) {
    requireRole(actor, ...reviewRoles);
    const { id, action, lock_version, review_note } = parse(review, input);
    return this.store.write(async tx => {
      const before = await tx.one<Snippet>(TABLE.snippets, { id });
      if (!before || !visible(actor, before)) throw new ActionError(403, 'Snippet unavailable');
      if (before.created_by === actor.id) throw new ActionError(403, 'Independent review required');
      const changed = new ActionError(409, 'Snippet changed. Reload before review');
      if (before.lock_version !== lock_version || before.status === 'archived' ||
          (action !== 'archive' && before.status !== 'draft')) throw changed;
      const now = new Date().toISOString();
      const patch = {
        status: ({ approve: 'approved', reject: 'rejected', archive: 'archived' } as const)[action],
        reviewed_by: actor.id, review_note, lock_version: lock_version + 1, updated_at: now,
      };
      if (!await tx.update(TABLE.snippets, { id, lock_version, status: before.status }, patch)) throw changed;
      const after = { ...before, ...patch };
      await auditChange(tx, 'reviewDraft', actor, 'snippet', before, after, now);
      return after;
    });
  }

  async submitFeedback(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    const data = parse(feedback, input);
    return this.store.write(async tx => {
      await requireReference(tx, actor, data);
      const now = new Date().toISOString();
      const row = { ...data, id: randomUUID(), actor_user_id: actor.id, created_at: now };
      await tx.insert(TABLE.feedback, row);
      await auditChange(tx, 'submitFeedback', actor, 'feedback', null, row, now);
      return row;
    });
  }

  async listKnowledgeHealth(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    const { domain_id } = parse(domain, input);
    const filters = filterDomain(domain_id);
    let pendingDraftCount = 0;
    for await (const _ of snippets(this.store, actor, 'draft', filters)) pendingDraftCount++;
    const approved = await published(this.store, actor, filters);
    const approvedModeledCount = approved.filter(row => row.layer === 'modeled').length;
    const counts = new Map<string, { ref_type: Feedback['ref_type']; ref_id: string; citations: number; useful: number }>();
    for await (const rows of batches<Feedback>(this.store, TABLE.feedback, {}, ['ref_type', 'ref_id', 'useful'])) {
      for (const { ref_type, ref_id, useful } of rows) {
        const key = ref_type + ':' + ref_id;
        const count = counts.get(key) ?? { ref_type, ref_id, citations: 0, useful: 0 };
        count.citations++;
        if (useful) count.useful++;
        counts.set(key, count);
      }
    }
    const allowed = new Set(approved.map(row => 'snippet:' + row.id));
    for (const row of await visibleMetrics(this.store, actor, domain_id)) allowed.add('metric:' + row.id);
    const ids = [...counts.values()].filter(row => row.ref_type === 'entity').map(row => row.ref_id);
    for (let i = 0; i < ids.length; i += 500) {
      const where = { entity_id: ids.slice(i, i + 500), expired_at: null };
      const entities = await this.store.list<DirectoryEntity>(TABLE.entities, where, [], 500, 0, ['entity_id', 'entity_type']);
      for (const row of entities) if (!domain_id || domain_id === row.entity_type) allowed.add('entity:' + row.entity_id);
      if ((!domain_id || domain_id === 'product_model') && entities.length < where.entity_id.length) {
        const missing = where.entity_id.filter(id => !entities.some(row => row.entity_id === id));
        const models = await this.store.list<{ entity_id: string }>(TABLE.models,
          { entity_id: missing, expired_at: null }, [], 500, 0, ['entity_id']);
        for (const row of models) allowed.add('entity:' + row.entity_id);
      }
    }
    const cited = [...counts].filter(([key]) => allowed.has(key))
      .map(([, row]) => ({ ...row, usefulRate: row.useful / row.citations }))
      .sort((a, b) => b.citations - a.citations || b.usefulRate - a.usefulRate);
    return {
      pendingDraftCount, approvedModeledCount, approvedLearnedCount: approved.length - approvedModeledCount,
      topCited: cited.slice(0, 20),
      frequentlyCorrected: cited.filter(row => row.usefulRate <= 0.5)
        .sort((a, b) => a.usefulRate - b.usefulRate).slice(0, 20),
      zeroCitationStale: approved.filter(row => !counts.has('snippet:' + row.id))
        .map(({ id, title, snippet_key, updated_at }) => ({ id, title, snippet_key, updated_at })),
    };
  }
}
