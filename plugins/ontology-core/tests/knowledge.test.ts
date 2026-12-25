import { expect, it, vi } from 'vitest';
import { serverMcpRegistry, type McpToolActor } from '../../workbench-shell/src/shared/server-registry';
import type { AuditEntry } from '../src/contracts';
import { READ_ROLES, ROLE } from '../src/server/authorization';
import { TABLE } from '../src/server/collections';
import { verifyAudit } from '../src/server/integrity';
import { KnowledgeService } from '../src/server/knowledge';
import { createMcp, createOntologyMcpProvider } from '../src/server/mcp';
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
  const service = new OntologyService(store, true);
  const rpc = createMcp(service, knowledge, metrics);
  const call = async (name: string, args: object = {}) => {
    const result = await rpc(reader, { jsonrpc: '2.0', id: 'sample', method: 'tools/call', params: { name, arguments: args } });
    expect(result).toMatchObject({ id: 'sample', jsonrpc: '2.0', result: { content: [{ type: 'text' }] } });
    return JSON.parse((result as { result: { content: { text: string }[] } }).result.content[0]!.text);
  };
  const audit = () => store.list<AuditEntry>(TABLE.audit, {}, [['seq_id', 'ASC']], 100, 0);
  return { store, service, knowledge, metrics, registry, rpc, call, audit };
}

const gatewayReader: McpToolActor = {
  userId: reader.id, numericUserId: null, roles: reader.roles, displayName: 'Reader',
  keyId: 'fixture', keyPrefix: 'fixture', keyName: 'Test',
};

function gatewaySetup() {
  const { store, service, knowledge, metrics, registry, audit } = setup();
  const gateway = serverMcpRegistry({ resourceManager: {} });
  gateway.register(createOntologyMcpProvider(service, knowledge, metrics));
  const execute = (name: string, args: Record<string, unknown>, actor = gatewayReader) => {
    const result = gateway.resolveTool(name, actor);
    if (result.status !== 'ok') throw new Error(result.status);
    return result.tool.execute(args, { actor, signal: new AbortController().signal });
  };
  return { gateway, execute, store, registry, audit };
}

it('exposes exactly seven platform tools only to ontology roles and gates the legacy alias', () => {
  const { gateway } = gatewaySetup();
  const tiers = {
    ontology_search: 'read', ontology_get_entity_360: 'read', ontology_list_domains: 'read',
    ontology_preview_draft_impact: 'read', ontology_query_metric: 'read',
    ontology_propose_draft: 'controlled_write', ontology_submit_feedback: 'controlled_write',
  };
  for (const role of Object.values(ROLE)) {
    const tools = gateway.listToolsForActor({ ...gatewayReader, roles: [role] });
    expect(tools).toHaveLength(7);
    expect(tools.every(tool => tool.domainId === 'platform')).toBe(true);
    expect(Object.fromEntries(tools.map(tool => [tool.name, tool.tier]))).toEqual(tiers);
  }
  for (const roles of [[], ['member'], ['finance_reader'], ['design_system_viewer'], ['design_system_viewer', ROLE.admin]]) {
    const actor = { ...gatewayReader, roles };
    expect(gateway.listToolsForActor(actor)).toEqual([]);
    for (const name of [...Object.keys(tiers), 'preview_draft_impact']) {
      expect(gateway.resolveTool(name, actor).status).toBe('denied');
    }
  }
});

it('denies design viewers before ontology reads, draft submission or feedback can reach storage', async () => {
  const { store, service, knowledge, metrics, rpc } = setup();
  const actor = { id: 'fixture-design', roles: ['design_system_viewer'] };
  expect(READ_ROLES).not.toContain('design_system_viewer');
  const accesses = [vi.spyOn(store, 'one'), vi.spyOn(store, 'list'), vi.spyOn(store, 'count'), vi.spyOn(store, 'write')];
  const actions = {
    listEntities: () => service.listEntities(actor, {}),
    getEntity360: () => service.getEntity360(actor, { entity_id: SELECTED_ID }),
    listRelations: () => service.listRelations(actor, { entity_id: SELECTED_ID }),
    listSyncRuns: () => service.listSyncRuns(actor, {}),
    listConflicts: () => service.listConflicts(actor, {}),
    listCrosswalk: () => service.listCrosswalk(actor, {}),
    listAudit: () => service.listAudit(actor, {}),
    listLockedNodes: () => service.listLockedNodes(actor, {}),
    issueConfirmation: () => service.issue(actor, {}),
    applyConflictAction: () => service.execute('applyConflictAction', actor, {}),
    listDomains: () => knowledge.listDomains(actor, {}),
    listDrafts: () => knowledge.listDrafts(actor, {}),
    previewDraftImpact: () => knowledge.previewDraftImpact(actor, { draft_id: SELECTED_ID }),
    searchKnowledge: () => knowledge.searchKnowledge(actor, { query: 'catalog' }),
    listKnowledgeHealth: () => knowledge.listKnowledgeHealth(actor, {}),
    listMetrics: () => metrics.listMetrics(actor, {}),
    queryMetric: () => metrics.queryMetric(actor, { metric_code: metric.metric_code }),
    proposeDraft: () => knowledge.proposeDraft(actor, draft),
    submitFeedback: () => knowledge.submitFeedback(actor, citation),
    mcp: () => rpc(actor, { jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  };
  for (const [name, run] of Object.entries(actions)) {
    await expect(Promise.resolve().then<unknown>(run), name).rejects.toMatchObject({ status: 403 });
  }
  for (const access of accesses) expect(access).not.toHaveBeenCalled();
});

it('executes reads and controlled writes with the gateway identity and resolves both preview names', async () => {
  const { execute, store, audit } = gatewaySetup();
  await expect(execute('ontology_get_entity_360', { entity_id: SELECTED_ID }))
    .resolves.toMatchObject({ entity, snippets: [] });
  const proposal = await execute('ontology_propose_draft', draft) as { id: string };
  expect(proposal).toMatchObject({ status: 'draft', created_by: gatewayReader.userId });
  const input = { draft_id: proposal.id };
  const preview = await execute('ontology_preview_draft_impact', input);
  expect(preview).toMatchObject({ ...input, affected_entities_count: 1 });
  await expect(execute('preview_draft_impact', input)).resolves.toEqual(preview);
  await execute('ontology_submit_feedback', citation);
  expect(store.tables.get(TABLE.feedback)).toMatchObject([{ ...citation, actor_user_id: gatewayReader.userId }]);
  const entries = await audit();
  expect(entries).toHaveLength(2);
  expect(verifyAudit(entries)).toBe(true);
});

it('preserves service errors and restricts finance metrics across discovery and execution', async () => {
  const { execute, registry } = gatewaySetup();
  const finance = { ...gatewayReader, roles: [ROLE.reader, 'finance_reader'] };
  const query = { metric_code: 'finance_count' };
  registry.registerView({ ...metric, ...query, domain_id: 'finance', visibility_roles_json: ['finance_reader'] });
  await expect(execute('ontology_list_domains', {})).resolves.toEqual({ domains: ['catalog'] });
  await expect(execute('ontology_search', { domain_id: 'finance' })).resolves.toMatchObject({ metrics: [], entities: [] });
  await expect(execute('ontology_query_metric', query)).rejects.toMatchObject({ status: 403 });
  await expect(execute('ontology_search', { domain_id: 'finance' }, finance)).resolves.toMatchObject({ metrics: [query] });
  await expect(execute('ontology_query_metric', query, finance)).resolves.toMatchObject({ rows: [{ value: 1 }] });
  await expect(execute('ontology_query_metric', { ...query, dimensions: ['status'] }, finance))
    .rejects.toMatchObject({ status: 400 });
  await expect(execute('ontology_list_domains', {}, { ...gatewayReader, userId: '' })).rejects.toMatchObject({ status: 401 });
  await expect(execute('ontology_get_entity_360', { entity_id: '550e8400-e29b-41d4-a716-446655440102' }))
    .rejects.toMatchObject({ status: 404 });
});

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

it('counts all feedback on search hits outside the top 20, separating types and uncited hits', async () => {
  const { store, knowledge, metrics } = setup();
  const snippet = { ...draft, layer: 'learned', status: 'approved', visibility_roles_json: [] };
  const popular = Array.from({ length: 20 }, (_, i) => ({ ...snippet, id: 'hit-' + i, snippet_key: 'popular-' + i }));
  store.tables.set(TABLE.snippets, [...popular, { ...snippet, id: SELECTED_ID, snippet_key: 'other' },
    { ...snippet, id: 'unused', snippet_key: 'other-unused' }]);
  const view = await metrics.upsertMetricView(maker, metric);
  store.tables.set(TABLE.feedback, [
    ...popular.flatMap(row => Array.from({ length: 3 }, () => ({ ...citation, ref_type: 'snippet', ref_id: row.id }))),
    { ...citation, ref_type: 'snippet' }, { ...citation, ref_type: 'snippet', useful: false },
    citation, { ...citation, ref_type: 'metric', ref_id: view.id },
  ]);
  const health = await knowledge.listKnowledgeHealth(reader, { limit: 20 });
  expect(health.topCited).toHaveLength(20);
  expect(health.topCited.some(row => row.ref_id === SELECTED_ID)).toBe(false);
  const hits = await knowledge.searchKnowledge(reader, { domain_id: 'catalog' });
  expect(hits.snippets).toContainEqual(expect.objectContaining({ id: SELECTED_ID, citationCount: 2 }));
  expect(hits.entities).toMatchObject([{ entity_id: SELECTED_ID, citationCount: 1 }]);
  expect(hits.metrics).toMatchObject([{ id: view.id, citationCount: 1 }]);
  const page = await knowledge.searchKnowledge(reader, { query: 'other', limit: 1, offset: 1 });
  expect(page.snippets).toMatchObject([{ id: 'unused', citationCount: 0 }]);
});

it('joins both health rankings to approved layers and graded active metrics, including degraded sources', async () => {
  const { store, knowledge, metrics } = setup();
  const view = await metrics.upsertMetricView(maker, { ...metric, measure_spec_json: { source_state: 'pending_data' } });
  store.tables.set(TABLE.snippets, [
    { ...draft, id: SELECTED_ID, layer: 'learned', status: 'approved', visibility_roles_json: [] },
  ]);
  await knowledge.submitFeedback(reader, { ...citation, ref_type: 'metric', ref_id: view.id, useful: false });
  await knowledge.submitFeedback(reader, { ...citation, ref_type: 'snippet', useful: false });
  const health = await knowledge.listKnowledgeHealth(reader, { domain_id: 'catalog' });
  for (const rows of [health.topCited, health.frequentlyCorrected]) {
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ ref_type: 'metric', displayName: metric.display_name, trustTier: 'empirical_estimate' }),
      expect.objectContaining({ ref_type: 'snippet', displayName: draft.title, trustTier: 'empirical_estimate' }),
    ]));
  }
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
    topCited: [{ ref_type: 'snippet', citations: 2, usefulRate: 0.5, trustTier: 'certified_rule' },
      { ref_type: 'entity', usefulRate: 1, displayName: entity.display_name, trustTier: 'certified_rule' }],
    frequentlyCorrected: [{ ref_type: 'snippet', trustTier: 'certified_rule' }], zeroCitationStale: [{ id: 'unused' }],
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
