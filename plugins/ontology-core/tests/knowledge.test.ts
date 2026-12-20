import { expect, it, vi } from 'vitest';
import type { AuditEntry } from '../src/contracts';
import { ROLE } from '../src/server/authorization';
import { TABLE } from '../src/server/collections';
import { verifyAudit } from '../src/server/integrity';
import { KnowledgeService } from '../src/server/knowledge';
import { createMcp } from '../src/server/mcp';
import { MetricQueryRegistry, MetricService } from '../src/server/metrics';
import { OntologyService } from '../src/server/service';
import { conflict, decider, maker, MemoryStore, SELECTED_ID } from './fixtures';

const reader = { id: 'fixture-reader', roles: [ROLE.reader] };
const root = { id: 'fixture-root', roles: [ROLE.admin] };
const draft = {
  domain_id: 'catalog', snippet_key: 'definition', title: 'Catalog', content: 'Example text', entity_ref: SELECTED_ID,
};
const metric = {
  domain_id: 'catalog', metric_code: 'catalog_size', display_name: 'Catalog size', source_view_key: 'ontology_entity_counts',
  allowed_dimensions_json: ['entity_type'],
};
const entity = {
  id: SELECTED_ID, entity_id: SELECTED_ID, entity_type: 'product_model', expired_at: null,
  canonical_code: 'sample', display_name: 'Catalog entry', owner_line: 'catalog', status: 'active',
};
const citation = { ref_type: 'entity', ref_id: SELECTED_ID, tool_name: 'ontology_search', useful: true, note: null };
const hidden = { visibility_roles_json: [ROLE.steward] };

function setup() {
  const store = new MemoryStore();
  store.tables.set(TABLE.entities, [entity]);
  const registry = new MetricQueryRegistry();
  const metrics = new MetricService(store, registry);
  const knowledge = new KnowledgeService(store, metrics);
  const rpc = createMcp(new OntologyService(store, true), knowledge, metrics);
  const call = async (name: string, args: object = {}) => {
    const result = await rpc(reader, { jsonrpc: '2.0', id: 'sample', method: 'tools/call', params: { name, arguments: args } });
    expect(result).toMatchObject({ id: 'sample', jsonrpc: '2.0', result: { content: [{ type: 'text' }] } });
    return JSON.parse((result as { result: { content: { text: string }[] } }).result.content[0]!.text);
  };
  const audit = () => store.list<AuditEntry>(TABLE.audit, {}, [['seq_id', 'ASC']], 100, 0);
  return { store, knowledge, metrics, registry, rpc, call, audit };
}

it('authenticates before parsing and never accepts a client-selected draft state or author', async () => {
  const { knowledge, metrics, store, rpc } = setup();
  const guest = { id: '', roles: [ROLE.admin] };
  for (const op of [
    knowledge.proposeDraft(guest, null), knowledge.searchKnowledge(guest, null), knowledge.listDrafts(guest, null),
    knowledge.reviewDraft(guest, null), knowledge.submitFeedback(guest, null), knowledge.listKnowledgeHealth(guest, null),
    metrics.upsertMetricView(guest, null), metrics.queryMetric(guest, null), metrics.listMetrics(guest, null), rpc(guest, null),
  ]) await expect(op).rejects.toMatchObject({ status: 401 });
  await expect(knowledge.listDrafts(reader, {})).rejects.toMatchObject({ status: 403 });
  await expect(knowledge.reviewDraft(reader, {})).rejects.toMatchObject({ status: 403 });
  for (const field of [{ status: 'approved' }, { layer: 'modeled' }, { created_by: maker.id }]) {
    await expect(knowledge.proposeDraft(root, { ...draft, ...field })).rejects.toMatchObject({ status: 400 });
  }
  expect(store.tables.has(TABLE.snippets)).toBe(false);
  const row = await knowledge.proposeDraft(maker, { ...draft, ...hidden });
  expect(row).toMatchObject({ layer: 'learned', status: 'draft', lock_version: 0, created_by: maker.id });
  expect(store.tables.get(TABLE.entities)).toEqual([entity]);
  expect((await knowledge.listDrafts(decider, {})).items).toEqual([]);
  expect((await knowledge.listDrafts(root, {})).items).toEqual([row]);
  const request = { id: row.id, lock_version: 0, action: 'approve' };
  await expect(knowledge.reviewDraft(decider, request)).rejects.toMatchObject({ status: 403 });
  await expect(knowledge.reviewDraft(maker, request)).rejects.toMatchObject({ status: 403 });
  await expect(knowledge.reviewDraft(root, request)).resolves.toMatchObject({ status: 'approved' });
});

it('serializes competing reviews, rolls failed audits back and enforces terminal states', async () => {
  const { store, knowledge, audit } = setup();
  const { id } = await knowledge.proposeDraft(reader, draft);
  const request = { id, action: 'approve', lock_version: 0 };
  store.failAudit = true;
  await expect(knowledge.reviewDraft(decider, request)).rejects.toThrow('transaction failure');
  expect(await store.one(TABLE.snippets, { id })).toMatchObject({ status: 'draft', lock_version: 0 });
  store.failAudit = false;
  const results = await Promise.allSettled([knowledge.reviewDraft(decider, request), knowledge.reviewDraft(maker, request)]);
  expect(results).toMatchObject([
    { status: 'fulfilled', value: { lock_version: 1, reviewed_by: decider.id } },
    { status: 'rejected', reason: { status: 409 } },
  ]);
  await expect(knowledge.reviewDraft(maker, { ...request, action: 'reject', lock_version: 1 })).rejects.toMatchObject({ status: 409 });
  await expect(knowledge.reviewDraft(maker, { ...request, action: 'archive', lock_version: 1 }))
    .resolves.toMatchObject({ status: 'archived', lock_version: 2 });
  const next = await knowledge.proposeDraft(reader, draft);
  await expect(knowledge.reviewDraft(decider, { id: next.id, action: 'reject', lock_version: 0 }))
    .resolves.toMatchObject({ status: 'rejected' });
  expect((await knowledge.searchKnowledge(reader, {})).snippets).toEqual([]);
  const entries = await audit();
  expect(entries).toHaveLength(5);
  expect(verifyAudit(entries)).toBe(true);
  expect(JSON.stringify(entries)).not.toContain(draft.content);
  entries[1]!.after_json = {};
  expect(verifyAudit(entries)).toBe(false);
});

it('applies modeled precedence across roles, domains, text matches and entity details before pagination', async () => {
  const { store, knowledge, metrics, call } = setup();
  const snippet = { ...draft, status: 'approved', layer: 'learned', visibility_roles_json: [] };
  store.tables.set(TABLE.snippets, [
    { ...snippet, id: SELECTED_ID, content: 'superseded' },
    { ...snippet, id: 'a', snippet_key: 'learned' },
    { ...snippet, id: 'z', snippet_key: 'model', layer: 'modeled' },
    { ...snippet, id: 'restricted', ...hidden, layer: 'modeled', domain_id: 'restricted', entity_ref: null },
    { ...snippet, id: 'invalid', snippet_key: 'broken', visibility_roles_json: 'unparseable' },
  ]);
  await metrics.upsertMetricView(maker, metric);
  await metrics.upsertMetricView(maker, { ...metric, ...hidden, metric_code: 'hidden', domain_id: 'restricted' });
  const hits = await call('ontology_search', { query: 'catalog' });
  expect(hits).toMatchObject({ entities: [{ entity_id: SELECTED_ID }], metrics: [{ metric_code: metric.metric_code }],
    snippets: [{ id: 'z' }, { id: 'a' }] });
  expect((await knowledge.searchKnowledge(reader, { domain_id: 'catalog', query: 'superseded' })).snippets).toEqual([]);
  expect((await knowledge.searchKnowledge(root, {})).snippets.map(row => row.id)).not.toContain(SELECTED_ID);
  expect((await knowledge.searchKnowledge(reader, { limit: 1 })).snippets).toMatchObject([{ id: 'z' }]);
  expect(await call('ontology_list_domains')).toEqual({ domains: ['catalog'] });
  expect(await call('ontology_get_entity_360', { entity_id: SELECTED_ID })).toMatchObject({ snippets: [{ id: 'z' }, { id: 'a' }] });
  await expect(knowledge.submitFeedback(reader, { ...citation, ref_type: 'snippet' })).rejects.toMatchObject({ status: 403 });
});

it('counts only visible live references, ranks usefulness and keeps notes private', async () => {
  const { knowledge, metrics, store, call, audit } = setup();
  const approved = { ...draft, id: SELECTED_ID, layer: 'modeled', status: 'approved', visibility_roles_json: [] };
  store.tables.set(TABLE.snippets, [approved, { ...approved, id: 'unused', snippet_key: 'unused', layer: 'learned' }]);
  await knowledge.proposeDraft(reader, draft);
  await knowledge.proposeDraft(maker, { ...draft, ...hidden });
  const view = await metrics.upsertMetricView(maker, { ...metric, ...hidden });
  const restricted = { ...citation, ref_type: 'metric', ref_id: view.id };
  await expect(knowledge.submitFeedback(reader, restricted)).rejects.toMatchObject({ status: 403 });
  await knowledge.submitFeedback(root, restricted);
  await call('ontology_submit_feedback', citation);
  await knowledge.submitFeedback(reader, { ...citation, ref_type: 'snippet' });
  await knowledge.submitFeedback(reader, { ...citation, ref_type: 'snippet', useful: false, note: 'private feedback' });
  expect(await knowledge.listKnowledgeHealth(reader, {})).toMatchObject({
    pendingDraftCount: 1, approvedModeledCount: 1, approvedLearnedCount: 1,
    topCited: [{ ref_type: 'snippet', citations: 2, usefulRate: 0.5 }, { ref_type: 'entity', usefulRate: 1 }],
    frequentlyCorrected: [{ ref_type: 'snippet' }], zeroCitationStale: [{ id: 'unused' }],
  });
  expect((await knowledge.listKnowledgeHealth(root, {})).topCited).toHaveLength(3);
  expect(JSON.stringify(await audit())).not.toContain('private feedback');
  expect(verifyAudit(await audit())).toBe(true);
});

it('gates metrics by active role, source, allowed dimensions and optimistic version', async () => {
  const { metrics, store, audit, registry } = setup();
  const query = { metric_code: metric.metric_code, dimensions: ['entity_type'] };
  await expect(metrics.upsertMetricView(decider, metric)).rejects.toMatchObject({ status: 403 });
  for (const extra of [{ source_view_key: 'unregistered' }, { allowed_dimensions_json: ['attrs_json'] }, { sql: 'arbitrary' }]) {
    await expect(metrics.upsertMetricView(root, { ...metric, ...extra })).rejects.toMatchObject({ status: 400 });
  }
  await metrics.upsertMetricView(root, { ...metric, visibility_roles_json: [ROLE.reviewer] });
  expect((await metrics.listMetrics(maker, {})).items).toEqual([]);
  await expect(metrics.upsertMetricView(maker, { ...metric, lock_version: 0 })).rejects.toMatchObject({ status: 403 });
  await expect(metrics.queryMetric(reader, query)).rejects.toMatchObject({ status: 403 });
  await expect(metrics.queryMetric(decider, { ...query, dimensions: ['status'] })).rejects.toMatchObject({ status: 400 });
  await expect(metrics.queryMetric(root, { ...query, sql: 'arbitrary' })).rejects.toMatchObject({ status: 400 });
  expect(await metrics.queryMetric(decider, query)).toMatchObject({ rows: [{ dimensions: { entity_type: 'product_model' }, value: 1 }] });
  store.failAudit = true;
  await expect(metrics.upsertMetricView(root, { ...metric, lock_version: 0 })).rejects.toThrow('transaction failure');
  store.failAudit = false;
  await expect(metrics.queryMetric(reader, query)).rejects.toMatchObject({ status: 403 });
  await metrics.upsertMetricView(root, { ...metric, lock_version: 0, status: 'deprecated' });
  await expect(metrics.upsertMetricView(root, { ...metric, lock_version: 0 })).rejects.toMatchObject({ status: 409 });
  await expect(metrics.queryMetric(root, query)).rejects.toMatchObject({ status: 403 });
  expect(verifyAudit(await audit())).toBe(true);
  const custom = vi.fn(async (_reader: object) => [{ value: 1, dimensions: {} }]);
  const unregister = registry.register('custom', [], custom);
  const other = { ...metric, metric_code: 'custom', source_view_key: 'custom', allowed_dimensions_json: [] };
  await metrics.upsertMetricView(maker, other);
  await metrics.queryMetric(reader, { metric_code: 'custom' });
  expect(custom.mock.calls[0]?.[0]).not.toHaveProperty('write');
  unregister();
  await expect(metrics.queryMetric(reader, { metric_code: 'custom' })).rejects.toMatchObject({ status: 400 });
});

it('serves seven MCP tools with nullable fields, JSON-RPC errors and constrained writes', async () => {
  const { rpc, call, store, metrics } = setup();
  const request = { id: 0, method: 'tools/list', jsonrpc: '2.0' };
  const result = await rpc(reader, request) as { result: { tools: { name: string }[] } };
  const tools = result.result.tools;
  expect(tools).toHaveLength(7);
  expect(tools.find(item => item.name === 'preview_draft_impact')).toMatchObject({
    inputSchema: { required: ['draft_id'], properties: { draft_id: { format: 'uuid' } }, additionalProperties: false },
  });
  for (const [name, field] of [['ontology_propose_draft', 'entity_ref'], ['ontology_submit_feedback', 'note']] as const) {
    expect(tools.find(item => item.name === name)).toMatchObject({
      inputSchema: { properties: { [field]: { type: ['string', 'null'] } } },
    });
  }
  expect(await rpc(reader, { ...request, jsonrpc: '1.0' })).toMatchObject({ error: { code: -32600 } });
  expect(await rpc(reader, { ...request, method: 'unknown' })).toMatchObject({ id: 0, error: { code: -32601 } });
  expect(await rpc(reader, { ...request, method: 'tools/call', params: { name: 'reviewDraft' } }))
    .toMatchObject({ error: { code: -32602 } });
  expect(await call('ontology_propose_draft', { ...draft, entity_ref: null })).toMatchObject({ status: 'draft', layer: 'learned' });
  store.tables.set(TABLE.conflicts, [{ ...conflict }]);
  await metrics.upsertMetricView(maker, { ...metric, source_view_key: 'ontology_conflict_summary', allowed_dimensions_json: ['state'] });
  expect(await call('ontology_query_metric', { metric_code: metric.metric_code, dimensions: ['state'] }))
    .toMatchObject({ rows: [{ dimensions: { state: 'new' }, value: 1 }] });
});
