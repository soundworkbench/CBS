import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { ROLE } from '../src/server/authorization';
import { TABLE } from '../src/server/collections';
import { verifyAudit } from '../src/server/integrity';
import { KnowledgeService } from '../src/server/knowledge';
import { OntologyMcp } from '../src/server/mcp';
import { MetricQueryRegistry, MetricService } from '../src/server/metrics';
import { OntologyService } from '../src/server/service';
import { conflict, decider, maker, MemoryStore, SELECTED_ID } from './fixtures';

const reader = { id: 'fixture-reader', roles: [ROLE.reader] };
const root = { id: 'fixture-root', roles: [ROLE.admin] };
const entity = {
  id: randomUUID(), entity_type: 'organization', entity_id: SELECTED_ID, expired_at: null,
  display_name: 'Sample entry', canonical_code: 'A1', status: 'active', owner_line: null,
};
const draft = {
  snippet_key: 'sample', title: 'Sample', content: 'Sample statement', domain_id: entity.entity_type,
  entity_ref: SELECTED_ID,
};
const metric = {
  metric_code: 'sample_count', display_name: 'Sample count', domain_id: entity.entity_type,
  source_view_key: 'ontology_entity_counts', allowed_dimensions_json: ['entity_type'],
};
const citation = { ref_type: 'snippet', tool_name: 'ontology_search', useful: true };
const restricted = { visibility_roles_json: [ROLE.steward] };
const decision = { action: 'approve', lock_version: 0 };

function setup() {
  const store = new MemoryStore();
  store.tables.set(TABLE.entities, [entity]);
  const ontology = new OntologyService(store, true);
  const knowledge = new KnowledgeService(store);
  const registry = new MetricQueryRegistry();
  const metrics = new MetricService(store, registry);
  const rpc = new OntologyMcp(ontology, knowledge, metrics);
  const audit = async () => (await ontology.listAudit(reader, {})).items.reverse();
  return { store, ontology, knowledge, metrics, registry, rpc, audit };
}

it('checks grants before validation and confines proposals to learned drafts', async () => {
  const { store, knowledge } = setup();
  await expect(knowledge.searchKnowledge({ id: '', roles: [] }, null)).rejects.toMatchObject({ status: 401 });
  await expect(knowledge.proposeDraft({ id: 'sample', roles: [] }, {})).rejects.toMatchObject({ status: 403 });
  for (const extra of [{ status: 'approved' }, { layer: 'modeled' }, { created_by: reader.id }, { reviewed_by: maker.id }]) {
    await expect(knowledge.proposeDraft(root, { ...draft, ...extra })).rejects.toMatchObject({ status: 400 });
  }
  await expect(knowledge.proposeDraft(reader, { ...draft, entity_ref: randomUUID() })).rejects.toMatchObject({ status: 404 });
  const row = await knowledge.proposeDraft(maker, { ...draft, ...restricted });
  expect(row).toMatchObject({ status: 'draft', layer: 'learned', created_by: maker.id, lock_version: 0 });
  expect(store.tables.get(TABLE.entities)).toEqual([entity]);
  expect((await knowledge.searchKnowledge(root, {})).snippets).toEqual([]);
  await expect(knowledge.listDrafts(reader, {})).rejects.toMatchObject({ status: 403 });
  expect((await knowledge.listDrafts(decider, {})).items).toEqual([]);
  expect((await knowledge.listDrafts(root, {})).items).toEqual([row]);
  for (const actor of [maker, { ...root, id: maker.id }, reader, decider]) {
    await expect(knowledge.reviewDraft(actor, { id: row.id, ...decision })).rejects.toMatchObject({ status: 403 });
  }
  await expect(knowledge.submitFeedback(root, { ...citation, ref_id: row.id })).rejects.toMatchObject({ status: 403 });
});

it('serializes review, rejects stale transitions, and rolls back with the shared audit chain', async () => {
  const { store, knowledge, audit } = setup();
  const { id } = await knowledge.proposeDraft(reader, draft);
  store.failAudit = true;
  await expect(knowledge.reviewDraft(decider, { id, ...decision })).rejects.toThrow('transaction failure');
  expect((await knowledge.listDrafts(decider, {})).items).toHaveLength(1);
  store.failAudit = false;
  const reviews = await Promise.allSettled([decider, maker].map(actor =>
    knowledge.reviewDraft(actor, { ...decision, id, review_note: 'Sample note' })));
  expect(reviews).toMatchObject([
    { status: 'fulfilled', value: { status: 'approved', reviewed_by: decider.id, lock_version: 1 } },
    { status: 'rejected', reason: { status: 409 } },
  ]);
  await expect(knowledge.reviewDraft(root, { id, action: 'reject', lock_version: 1 })).rejects.toMatchObject({ status: 409 });
  await knowledge.reviewDraft(root, { id, action: 'archive', lock_version: 1 });
  const second = await knowledge.proposeDraft(reader, draft);
  await knowledge.reviewDraft(maker, { id: second.id, action: 'reject', lock_version: 0 });
  expect((await knowledge.searchKnowledge(root, {})).snippets).toEqual([]);
  const entries = await audit();
  expect(entries.map(row => row.action_name)).toEqual(['proposeDraft', 'reviewDraft', 'reviewDraft', 'proposeDraft', 'reviewDraft']);
  expect(verifyAudit(entries)).toBe(true);
  expect(JSON.stringify(entries)).not.toContain('Sample');
  entries[1]!.after_json = {};
  expect(verifyAudit(entries)).toBe(false);
});

it('applies precedence before searching across domains, roles, and entities', async () => {
  const { store, knowledge, metrics } = setup();
  const learned = { ...draft, id: randomUUID(), layer: 'learned', status: 'approved', visibility_roles_json: [] };
  const model = { ...learned, id: randomUUID(), layer: 'modeled', content: 'Canonical' };
  const extra = { ...learned, id: randomUUID(), snippet_key: 'other', content: 'Extra' };
  const hidden = { ...model, ...restricted, id: randomUUID(), snippet_key: 'private', domain_id: 'limited', entity_ref: null };
  store.tables.set(TABLE.snippets, [learned, extra, model, hidden,
    { ...learned, snippet_key: 'private', id: randomUUID() },
    { ...learned, snippet_key: 'invalid', id: randomUUID(), visibility_roles_json: 'invalid' }]);
  const view = await metrics.upsertMetricView(maker, metric);
  await metrics.upsertMetricView(maker, { ...metric, metric_code: 'hidden', ...restricted });
  const result = await knowledge.searchKnowledge(reader, { keyword: 'SAMPLE' });
  expect(result.entities).toMatchObject([{ entity_id: SELECTED_ID }]);
  expect(result.metrics).toEqual([view]);
  expect(result.snippets).toEqual([model, extra]);
  expect((await knowledge.searchKnowledge(reader, { keyword: 'statement' })).snippets).toEqual([]);
  expect((await knowledge.searchKnowledge(reader, { limit: 1 })).snippets).toEqual([model]);
  expect(await knowledge.forEntity(reader, SELECTED_ID)).toEqual([model, extra]);
  expect((await knowledge.listDomains(reader, {})).domains).not.toContain('limited');
  for (const actor of [maker, root]) {
    expect((await knowledge.searchKnowledge(actor, { domain_id: 'limited' })).snippets).toEqual([hidden]);
  }
  await expect(knowledge.submitFeedback(root, { ...citation, ref_id: learned.id })).rejects.toMatchObject({ status: 403 });
});

it('counts only visible references, including after a metric visibility change', async () => {
  const { knowledge, store, metrics, audit } = setup();
  const row = await knowledge.proposeDraft(reader, draft);
  await knowledge.reviewDraft(decider, { ...decision, id: row.id });
  const privateRow = await knowledge.proposeDraft(maker, { ...draft, ...restricted, snippet_key: 'private' });
  await knowledge.reviewDraft(root, { ...decision, id: privateRow.id });
  await knowledge.proposeDraft(reader, draft);
  await knowledge.proposeDraft(maker, { ...draft, ...restricted });
  const model = { ...row, status: 'approved', id: randomUUID(), layer: 'modeled', snippet_key: 'stale' };
  store.tables.get(TABLE.snippets)!.push(model);
  const view = await metrics.upsertMetricView(maker, metric);
  await knowledge.submitFeedback(reader, { ...citation, ref_type: 'metric', ref_id: view.id });
  await metrics.upsertMetricView(maker, { ...metric, ...restricted, lock_version: 0 });
  await expect(knowledge.submitFeedback(reader, { ...citation, ref_type: 'metric', ref_id: view.id })).rejects.toMatchObject({ status: 403 });
  await expect(knowledge.submitFeedback(reader, { ...citation, ref_id: privateRow.id })).rejects.toMatchObject({ status: 403 });
  await knowledge.submitFeedback(maker, { ...citation, ref_id: privateRow.id });
  await knowledge.submitFeedback(reader, { ...citation, ref_type: 'entity', ref_id: SELECTED_ID });
  for (const useful of [true, false, false]) {
    const rating = await knowledge.submitFeedback(reader, { ...citation, ref_id: row.id, useful, note: 'Sample feedback' });
    expect(rating.actor_user_id).toBe(reader.id);
  }
  const health = await knowledge.listKnowledgeHealth(reader, {});
  expect(health).toMatchObject({
    pendingDraftCount: 1, approvedModeledCount: 1, approvedLearnedCount: 1,
    topCited: [{ ref_id: row.id, citations: 3, usefulRate: 1 / 3 }, { ref_type: 'entity', usefulRate: 1 }],
    frequentlyCorrected: [{ ref_id: row.id }], zeroCitationStale: [{ id: model.id }],
  });
  expect(JSON.stringify(health)).not.toContain('Sample feedback');
  expect(await knowledge.listKnowledgeHealth(root, {})).toMatchObject({ pendingDraftCount: 2, approvedLearnedCount: 2 });
  expect(verifyAudit(await audit())).toBe(true);
});

it('checks metric grants, source and view dimensions, optimistic versions and read-only counts', async () => {
  const { metrics, store, audit } = setup();
  const input = { ...metric, ...restricted };
  const request = { metric_code: metric.metric_code, dimensions: ['entity_type'] };
  await expect(metrics.upsertMetricView(decider, metric)).rejects.toMatchObject({ status: 403 });
  await expect(metrics.upsertMetricView(root, { ...metric, source_view_key: 'unknown' })).rejects.toMatchObject({ status: 403 });
  await expect(metrics.upsertMetricView(root, { ...metric, allowed_dimensions_json: ['attrs_json'] })).rejects.toMatchObject({ status: 400 });
  await metrics.upsertMetricView(maker, input);
  expect((await metrics.listMetrics(reader, {})).items).toEqual([]);
  await expect(metrics.queryMetric(reader, request)).rejects.toMatchObject({ status: 403 });
  await expect(metrics.queryMetric(root, { metric_code: 'missing' })).rejects.toMatchObject({ status: 403 });
  await expect(metrics.queryMetric(root, { ...request, dimensions: ['status'] })).rejects.toMatchObject({ status: 400 });
  await expect(metrics.queryMetric(root, { ...request, sql: 'SELECT 1' })).rejects.toMatchObject({ status: 400 });
  store.tables.get(TABLE.entities)!.push({ ...entity, expired_at: '2026-01-01' });
  expect(await metrics.queryMetric(root, request)).toMatchObject({
    ...request, rows: [{ dimensions: { entity_type: entity.entity_type }, value: 1 }],
  });
  expect(await metrics.queryMetric(maker, { metric_code: metric.metric_code })).toMatchObject({ rows: [{ value: 1 }] });
  await expect(metrics.upsertMetricView(maker, input)).rejects.toMatchObject({ status: 409 });
  await metrics.upsertMetricView(root, { ...input, lock_version: 0, status: 'deprecated' });
  await expect(metrics.upsertMetricView(root, { ...input, lock_version: 0 })).rejects.toMatchObject({ status: 409 });
  await expect(metrics.queryMetric(root, request)).rejects.toMatchObject({ status: 403 });
  store.tables.set(TABLE.conflicts, [{ ...conflict }]);
  await metrics.upsertMetricView(maker, { ...metric, metric_code: 'queue', source_view_key: 'ontology_conflict_summary',
    allowed_dimensions_json: ['state'] });
  expect(await metrics.queryMetric(reader, { metric_code: 'queue', dimensions: ['state'] }))
    .toMatchObject({ rows: [{ dimensions: { state: 'new' }, value: 1 }] });
  const entries = await audit();
  expect(entries.map(row => row.action_name)).toEqual(Array(3).fill('upsertMetricView'));
  expect(verifyAudit(entries)).toBe(true);
});

it('isolates metric providers by host, passes a reader and fails closed after unregister', async () => {
  const { registry, metrics, store } = setup();
  const unregister = registry.register('fixture_counts', [], async ({ reader }) => {
    expect(reader).not.toHaveProperty('write');
    return [{ dimensions: {}, value: 4 }];
  });
  const input = { ...metric, source_view_key: 'fixture_counts', allowed_dimensions_json: [] };
  await expect(setup().metrics.upsertMetricView(maker, input)).rejects.toMatchObject({ status: 403 });
  store.failAudit = true;
  await expect(metrics.upsertMetricView(maker, input)).rejects.toThrow('transaction failure');
  expect(store.tables.has(TABLE.metrics)).toBe(false);
  store.failAudit = false;
  await metrics.upsertMetricView(maker, input);
  const request = { metric_code: input.metric_code };
  expect(await metrics.queryMetric(reader, request)).toMatchObject({ rows: [{ value: 4 }] });
  unregister();
  await expect(metrics.queryMetric(reader, request)).rejects.toMatchObject({ status: 403 });
});

it('advertises exactly six MCP tools and routes them through the same permission checks', async () => {
  const { rpc, store, knowledge, metrics } = setup();
  const request = { jsonrpc: '2.0', id: 'sample-id', method: 'tools/call' };
  const invoke = (name: string, args: object) => rpc.handle(reader, { ...request, params: { name, arguments: args } });
  async function value(name: string, args: object) {
    const response = await invoke(name, args);
    expect(response).toMatchObject({ jsonrpc: '2.0', id: request.id, result: { content: [{ type: 'text' }] } });
    const { result } = response as { result: { content: [{ text: string }] } };
    return JSON.parse(result.content[0].text);
  }
  await expect(rpc.handle({ id: 'sample', roles: [] }, request)).rejects.toMatchObject({ status: 403 });
  const list = { ...request, method: 'tools/list' };
  const notification = { jsonrpc: '2.0', method: 'notifications/initialized' };
  expect(await rpc.handle(reader, [notification, list])).toMatchObject([{ result: { tools: [
    'ontology_search', 'ontology_get_entity_360', 'ontology_list_domains', 'ontology_propose_draft',
    'ontology_submit_feedback', 'ontology_query_metric',
  ].map(name => ({ name, inputSchema: { type: 'object' } })) } }]);
  expect(await rpc.handle(reader, {})).toMatchObject({ error: { code: -32600 } });
  expect(await rpc.handle(reader, { ...request, method: 'unknown' })).toMatchObject({ error: { code: -32601 } });
  expect(await invoke('ontology_review_draft', {})).toMatchObject({ error: { code: -32602 } });
  expect(await invoke('ontology_propose_draft', { ...draft, status: 'approved' })).toMatchObject({ error: { code: -32602 } });
  expect(await rpc.handle(reader, { ...notification, method: 'tools/call',
    params: { name: 'ontology_propose_draft', arguments: draft } })).toBeUndefined();
  expect(store.tables.has(TABLE.snippets)).toBe(false);
  const row = await value('ontology_propose_draft', draft);
  expect(row).toMatchObject({ status: 'draft', layer: 'learned' });
  expect(await value('ontology_get_entity_360', { entity_id: SELECTED_ID })).toMatchObject({ snippets: [] });
  await knowledge.reviewDraft(decider, { id: row.id, ...decision });
  const hidden = await knowledge.proposeDraft(maker, { ...draft, ...restricted, snippet_key: 'private' });
  await knowledge.reviewDraft(root, { id: hidden.id, ...decision });
  expect(await value('ontology_get_entity_360', { entity_id: SELECTED_ID })).toMatchObject({
    entity: { entity_id: SELECTED_ID }, snippets: [{ id: row.id }],
  });
  expect(await value('ontology_search', { keyword: 'Sample' })).toMatchObject({ snippets: [{ id: row.id }] });
  expect((await value('ontology_list_domains', {})).domains).toContain(entity.entity_type);
  expect(await value('ontology_submit_feedback', { ...citation, ref_id: row.id })).toMatchObject({ actor_user_id: reader.id });
  await metrics.upsertMetricView(maker, metric);
  expect(await value('ontology_query_metric', { metric_code: metric.metric_code })).toMatchObject({ rows: [{ value: 1 }] });
  await metrics.upsertMetricView(maker, { ...metric, ...restricted, lock_version: 0 });
  expect(await invoke('ontology_query_metric', { metric_code: metric.metric_code })).toMatchObject({ result: { isError: true } });
});
