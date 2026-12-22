import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { DirectoryEntity, Entity360, EvidenceGrade, KnowledgeSearchResult } from '../contracts';
import { ActionError, READ_ROLES, requireRole, ROLE, visibleTo, type Actor } from './authorization';
import { TABLE } from './collections';
import { draftImpact, draftLocks } from './draft-impact';
import { digest } from './integrity';
import { MetricService } from './metrics';
import { checkLocks } from './node-locks';
import { appendAudit, listEntitiesPage } from './service';
import { scanRows, type Store } from './store';
import { jsonObject, key, page, parse, previewDraftImpactInput, version, visibilityRoles } from './validation';

const reviewers = [ROLE.admin, ROLE.steward, ROLE.reviewer];
const draft = z.object({
  snippet_key: key, domain_id: key, entity_ref: z.string().trim().min(1).max(255).nullable().default(null),
  target_entity_id: z.string().uuid().optional(), scope: z.enum(['entity', 'domain']).optional(),
  title: key, content: z.string().trim().min(1).max(16000),
  visibility_roles_json: visibilityRoles, provenance_json: jsonObject.default({}),
}).strict().transform(({ target_entity_id, entity_ref, scope, ...values }, ctx) => {
  const ref = target_entity_id ?? entity_ref;
  if ((target_entity_id && entity_ref && entity_ref !== target_entity_id) ||
      (scope && scope !== (ref ? 'entity' : 'domain'))) {
    ctx.addIssue({ code: 'custom', message: 'Inconsistent draft scope', path: ['entity_ref'] });
  }
  return { ...values, entity_ref: ref };
});
const review = z.object({
  id: z.string().uuid(), action: z.enum(['approve', 'reject', 'archive']), lock_version: version,
  override_lock: z.boolean().default(false),
  review_note: z.string().trim().max(2000).nullable().default(null),
}).strict();
const feedback = z.object({
  ref_type: z.enum(['entity', 'snippet', 'metric']), ref_id: z.string().uuid(), tool_name: key,
  useful: z.boolean(), note: z.string().trim().max(2000).nullable().default(null),
}).strict();
const listing = z.object({ ...page, domain_id: key.optional() }).strict();
const search = listing.extend({ query: key.optional() });
const health = z.object({ domain_id: key.optional(), limit: page.limit }).strict();

type Snippet = z.infer<typeof draft> & {
  id: string; layer: 'modeled' | 'learned'; status: 'draft' | 'approved' | 'rejected' | 'archived';
  created_by: string; reviewed_by: string | null; review_note: string | null; superseded_by: string | null;
  lock_version: number; created_at: string; updated_at: string;
};
type Feedback = z.infer<typeof feedback>;
type Reference = { displayName: string; trustTier: EvidenceGrade };
type Citation = Reference & Pick<Feedback, 'ref_type' | 'ref_id'> & { citations: number; usefulCount: number };

const entityGrade = 'certified_rule';
function snippetGrade(row: Snippet): EvidenceGrade {
  return row.layer === 'modeled' ? 'certified_rule' : 'empirical_estimate';
}

export class KnowledgeService {
  constructor(private readonly store: Store, private readonly metrics = new MetricService(store)) {}

  private async approved(actor: Actor, domain_id?: string, refs?: string[]) {
    // A modeled key suppresses learned text even if the model is outside the requested scope.
    const modeled = new Set<string>();
    const rows: Snippet[] = [];
    for (const layer of ['modeled', 'learned']) {
      for await (const row of scanRows<Snippet>(this.store, TABLE.snippets, { status: 'approved', layer })) {
        if (layer === 'modeled') modeled.add(row.snippet_key);
        else if (modeled.has(row.snippet_key)) continue;
        if (domain_id && domain_id !== row.domain_id) continue;
        if (refs && (!row.entity_ref || !refs.includes(row.entity_ref))) continue;
        if (visibleTo(actor, row)) rows.push(row);
      }
    }
    return rows;
  }

  async entitySnippets(actor: Actor, detail: Entity360) {
    requireRole(actor, ...READ_ROLES);
    return this.approved(actor, undefined, [detail.entity.entity_id, ...detail.crosswalks.map(row => row.urn)]);
  }

  private async withCitationCounts<T extends object>(
    ref_type: Feedback['ref_type'], rows: T[], idOf: (row: T) => string,
  ) {
    // One feedback record counts as one citation, including negative feedback.
    const counts = new Map(rows.map(row => [idOf(row), 0]));
    if (counts.size) {
      const where = { ref_type, ref_id: [...counts.keys()] };
      for await (const { ref_id } of scanRows<Pick<Feedback, 'ref_id'>>(this.store, TABLE.feedback, where, ['ref_id'])) {
        counts.set(ref_id, counts.get(ref_id)! + 1);
      }
    }
    return rows.map(row => ({ ...row, citationCount: counts.get(idOf(row))! }));
  }

  async searchKnowledge(actor: Actor, input: unknown): Promise<KnowledgeSearchResult> {
    requireRole(actor, ...READ_ROLES);
    const { query, domain_id, limit, offset } = parse(search, input);
    const term = query?.toLowerCase() ?? '';
    const matches = (...fields: string[]) => fields.some(field => field.toLowerCase().includes(term));
    const snippets = (await this.approved(actor, domain_id)).filter(row => matches(row.snippet_key, row.title, row.content));
    const metrics = (await this.metrics.activeViews(actor, domain_id))
      .filter(row => matches(row.metric_code, row.display_name, row.description));
    const entities = await listEntitiesPage(this.store, {
      ...(query && { keyword: query }), ...(domain_id && { owner_line: domain_id }), offset, limit,
    });
    const more = entities.nextOffset !== null || Math.max(metrics.length, snippets.length) > offset + limit;
    const [entityHits, snippetHits, metricHits] = await Promise.all([
      this.withCitationCounts('entity', entities.items, row => row.entity_id),
      this.withCitationCounts('snippet', snippets.slice(offset, offset + limit), row => row.id),
      this.withCitationCounts('metric', metrics.slice(offset, offset + limit), row => row.id),
    ]);
    return {
      entities: entityHits.map(row => ({ ...row, evidence_grade: entityGrade })),
      snippets: snippetHits.map(row => ({ ...row, evidence_grade: snippetGrade(row) })),
      metrics: metricHits, nextOffset: more ? offset + limit : null,
    };
  }

  async listDomains(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    parse(z.object({}).strict(), input);
    const domains = new Set<string>();
    for (const row of await this.approved(actor)) domains.add(row.domain_id);
    for (const row of await this.metrics.activeViews(actor)) domains.add(row.domain_id);
    for await (const row of scanRows<DirectoryEntity>(this.store, TABLE.entities, { expired_at: null }, ['owner_line'])) {
      if (row.owner_line) domains.add(row.owner_line);
    }
    return { domains: [...domains].sort() };
  }

  async proposeDraft(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    const values = parse(draft, input);
    if (!visibleTo(actor, values)) throw new ActionError(403, 'Draft unavailable');
    return this.store.write(async tx => {
      const now = new Date().toISOString();
      const row: Snippet = {
        ...values, id: randomUUID(), layer: 'learned', status: 'draft', created_by: actor.id,
        reviewed_by: null, review_note: null, superseded_by: null, lock_version: 0, created_at: now, updated_at: now,
      };
      await tx.insert(TABLE.snippets, row);
      await appendAudit(tx, 'proposeDraft', actor, {
        target: row.id, entityType: 'knowledge_snippet', before: null, after: digest(row),
      }, {});
      return row;
    });
  }

  private async drafts(actor: Actor, domain_id?: string) {
    const rows = [];
    const where = { status: 'draft', ...(domain_id && { domain_id }) };
    for await (const row of scanRows<Snippet>(this.store, TABLE.snippets, where)) {
      if (visibleTo(actor, row)) rows.push(row);
    }
    return rows;
  }

  async listDrafts(actor: Actor, input: unknown) {
    requireRole(actor, ...reviewers);
    const { domain_id, limit, offset } = parse(listing, input);
    const rows = await this.drafts(actor, domain_id);
    return { items: rows.slice(offset, offset + limit), nextOffset: rows.length > offset + limit ? offset + limit : null };
  }

  async previewDraftImpact(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    const { draft_id } = parse(previewDraftImpactInput, input);
    const row = await this.store.one<Snippet>(TABLE.snippets, { id: draft_id, status: 'draft' });
    if (!row || !visibleTo(actor, row)) throw new ActionError(403, 'Draft unavailable');
    return draftImpact(this.store, actor, row, await this.metrics.activeViews(actor));
  }

  async reviewDraft(actor: Actor, input: unknown) {
    requireRole(actor, ...reviewers);
    const { id, action, lock_version, review_note, override_lock } = parse(review, input);
    return this.store.write(async tx => {
      const before = await tx.one<Snippet>(TABLE.snippets, { id });
      if (!before || !visibleTo(actor, before)) throw new ActionError(403, 'Snippet unavailable');
      if (before.created_by === actor.id) throw new ActionError(403, 'A different reviewer is required');
      const allowed = before.status === 'draft' || (action === 'archive' && ['approved', 'rejected'].includes(before.status));
      const trace = action === 'approve' ? checkLocks(actor, await draftLocks(tx, before), override_lock) : {};
      const changes = {
        status: ({ approve: 'approved', reject: 'rejected', archive: 'archived' } as const)[action],
        reviewed_by: actor.id, review_note, lock_version: lock_version + 1, updated_at: new Date().toISOString(),
      };
      if (!allowed || before.lock_version !== lock_version ||
          !await tx.update(TABLE.snippets, { id, lock_version, status: before.status }, changes)) {
        throw new ActionError(409, 'Snippet changed. Reload before reviewing');
      }
      const row = { ...before, ...changes };
      await appendAudit(tx, 'reviewDraft', actor, {
        target: id, entityType: 'knowledge_snippet', before: digest(before), after: digest(row),
      }, { action, lock_version: row.lock_version, ...trace });
      return row;
    });
  }

  async submitFeedback(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    const values = parse(feedback, input);
    return this.store.write(async tx => {
      const { ref_type, ref_id: id } = values;
      let available = false;
      if (ref_type === 'entity') {
        available = Boolean(await tx.one(TABLE.entities, { entity_id: id, expired_at: null }));
      } else if (ref_type === 'metric') {
        const metric = await tx.one<{ visibility_roles_json: unknown }>(TABLE.metrics, { id, status: 'active' });
        available = !!metric && visibleTo(actor, metric);
      } else {
        const row = await tx.one<Snippet>(TABLE.snippets, { id, status: 'approved' });
        available = !!row && visibleTo(actor, row) && (row.layer === 'modeled' ||
          !await tx.one(TABLE.snippets, { snippet_key: row.snippet_key, status: 'approved', layer: 'modeled' }));
      }
      if (!available) throw new ActionError(403, 'Reference unavailable');
      const row = { ...values, id: randomUUID(), actor_user_id: actor.id, created_at: new Date().toISOString() };
      await tx.insert(TABLE.feedback, row);
      await appendAudit(tx, 'submitFeedback', actor, {
        target: row.id, entityType: 'knowledge_feedback', before: null, after: digest(row),
      }, {});
      return { id: row.id };
    });
  }

  async listKnowledgeHealth(actor: Actor, input: unknown) {
    requireRole(actor, ...READ_ROLES);
    const { domain_id, limit } = parse(health, input);
    const snippets = await this.approved(actor, domain_id);
    const visible = new Map<string, Reference>();
    for (const row of snippets) {
      visible.set('snippet:' + row.id, { displayName: row.title, trustTier: snippetGrade(row) });
    }
    for (const row of await this.metrics.activeViews(actor, domain_id)) {
      visible.set('metric:' + row.id, { displayName: row.display_name, trustTier: row.evidence_grade });
    }
    const where = { expired_at: null, ...(domain_id && { owner_line: domain_id }) };
    for await (const row of scanRows<DirectoryEntity>(this.store, TABLE.entities, where, ['entity_id', 'display_name'])) {
      visible.set('entity:' + row.entity_id, { displayName: row.display_name, trustTier: entityGrade });
    }
    const counts = new Map<string, Citation>();
    for await (const { ref_type, ref_id, useful } of scanRows<Feedback>(this.store, TABLE.feedback, {},
      ['ref_type', 'ref_id', 'useful'])) {
      const key = ref_type + ':' + ref_id;
      const reference = visible.get(key);
      if (!reference) continue;
      const entry = counts.get(key) ?? { ...reference, ref_type, ref_id, citations: 0, usefulCount: 0 };
      entry.citations++;
      if (useful) entry.usefulCount++;
      counts.set(key, entry);
    }
    const cited = [...counts.values()].map(row => ({ ...row, usefulRate: row.usefulCount / row.citations }))
      .sort((a, b) => b.citations - a.citations);
    return {
      pendingDraftCount: (await this.drafts(actor, domain_id)).length,
      approvedModeledCount: snippets.filter(row => row.layer === 'modeled').length,
      approvedLearnedCount: snippets.filter(row => row.layer === 'learned').length,
      topCited: cited.slice(0, limit),
      frequentlyCorrected: cited.filter(row => row.usefulRate <= 0.5).sort((a, b) => a.usefulRate - b.usefulRate).slice(0, limit),
      zeroCitationStale: snippets.filter(row => !counts.has('snippet:' + row.id)).slice(0, limit)
        .map(({ id, snippet_key, title }) => ({ id, snippet_key, title })),
    };
  }
}
