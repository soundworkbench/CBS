import { z } from 'zod';
import type { Crosswalk, DirectoryEntity, DraftImpact, EntityRelation, KnowledgeSnippet, MetricView } from '../contracts';
import { visibleTo, type Actor } from './authorization';
import { TABLE } from './collections';
import { activeLocks } from './node-locks';
import { scanRows, type Reader } from './store';

type Draft = Pick<KnowledgeSnippet, 'id' | 'entity_ref' | 'domain_id' | 'snippet_key' | 'layer'>;
const uuid = z.string().uuid();

// Both the preview and the transactional check resolve an entity's aliases.
async function entityTargets(reader: Reader, draft: Draft) {
  const ids = new Set<string>();
  const keys = new Set<string>();
  const ref = draft.entity_ref;
  let where;
  if (ref) {
    keys.add(ref);
    const id = uuid.safeParse(ref).success ? ref.toLowerCase()
      : (await reader.one<Crosswalk>(TABLE.crosswalk, { urn: ref }))?.entity_id;
    if (id) keys.add(id);
    where = id ? { entity_id: id } : { canonical_code: ref, owner_line: draft.domain_id };
  } else {
    where = { owner_line: draft.domain_id };
  }
  for await (const row of scanRows<DirectoryEntity>(reader, TABLE.entities,
    { ...where, expired_at: null }, ['entity_id', 'canonical_code'])) {
    ids.add(row.entity_id);
    keys.add(row.entity_id);
    keys.add(row.canonical_code);
  }
  const entityIds = [...ids];
  for (let i = 0; i < entityIds.length; i += 500) {
    const filter = { entity_id: entityIds.slice(i, i + 500) };
    for await (const row of scanRows<Crosswalk>(reader, TABLE.crosswalk, filter, ['urn'])) keys.add(row.urn);
  }
  return { ids, keys };
}

export async function draftLocks(reader: Reader, draft: Draft, entityKeys?: Set<string>) {
  const locks = await activeLocks(reader, 'rule', new Set([draft.snippet_key]));
  if (!entityKeys && draft.entity_ref) entityKeys = (await entityTargets(reader, draft)).keys;
  if (entityKeys) locks.push(...await activeLocks(reader, 'entity', entityKeys));
  return locks;
}

async function relationCount(reader: Reader, ids: Set<string>) {
  const values = [...ids];
  let count = 0;
  for (let i = 0; i < values.length; i += 500) {
    const batch = values.slice(i, i + 500);
    for (const field of ['from_entity_id', 'to_entity_id']) {
      const where = { [field]: batch, expired_at: null };
      for await (const edge of scanRows<EntityRelation>(reader, TABLE.relations, where, ['from_entity_id'])) {
        // Internal edges already count in the outgoing direction.
        if (field === 'from_entity_id' || !ids.has(edge.from_entity_id)) count++;
      }
    }
  }
  return count;
}

export async function draftImpact(reader: Reader, actor: Actor, draft: Draft, views: MetricView[]): Promise<DraftImpact> {
  const { ids, keys } = await entityTargets(reader, draft);
  const locked_targets = await draftLocks(reader, draft, keys);
  const affected_metrics = views.filter(view =>
    view.domain_id === draft.domain_id || view.metric_code === draft.snippet_key || keys.has(view.metric_code)
    || view.measure_spec_json?.snippet_key === draft.snippet_key)
    .map(({ metric_code, display_name }) => ({ metric_code, display_name }));
  locked_targets.push(...await activeLocks(reader, 'metric', new Set(affected_metrics.map(row => row.metric_code))));
  let modeled_override_count = 0;
  if (draft.layer === 'modeled') {
    const where = { status: 'approved', domain_id: draft.domain_id, snippet_key: draft.snippet_key };
    for await (const row of scanRows<KnowledgeSnippet>(reader, TABLE.snippets, where, ['visibility_roles_json'])) {
      if (visibleTo(actor, row)) modeled_override_count++;
    }
  }
  const medium = ids.size + affected_metrics.length >= 3 || modeled_override_count > 0;
  return {
    draft_id: draft.id, risk_level: locked_targets.length ? 'high' : medium ? 'medium' : 'low',
    locked_targets, affected_entities_count: ids.size, affected_relations_count: await relationCount(reader, ids),
    affected_metrics, modeled_override_count,
    summary: {
      domain_id: draft.domain_id, snippet_key: draft.snippet_key, layer: draft.layer,
      scope: draft.entity_ref ? 'entity' : 'domain',
      affected_metrics_count: affected_metrics.length, locked_targets_count: locked_targets.length,
    },
  };
}
